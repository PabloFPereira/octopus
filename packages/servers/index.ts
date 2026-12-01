import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { readFile, realpath, stat } from 'node:fs/promises';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import path from 'node:path';
import { StringDecoder } from 'node:string_decoder';
import type { LocalServer, LocalServerInput, LocalServerLogs, LocalServersReport, LocalServerView, ServerCommandSuggestion, Session } from '../contracts';
import { isLocalHttpUrl, localServerInput, serverSchemas, type ListenerTarget } from '../contracts/servers';
import { Store } from '../persistence';
import { canonicalDirectory, pathKey, redactDiagnostics, projectEnvironment } from '../security';
import { killProcessTree } from '../processes';
import { parseServerCommand, resolveServerExecutable, serverSpawnCommand } from './commands';
import { discoverLocalListeners, type ListenerInventory, type RawListener } from './inventory';
import { terminateExternalListener } from './terminate';

interface ServerJob { child: ChildProcessWithoutNullStreams; started: string; stopping: boolean; closed: Promise<void> }
interface LastExit { code: number | null; error: string | null }
export function serverPort(url: string): number { const parsed = new URL(url); return Number(parsed.port || (parsed.protocol === 'https:' ? 443 : 80)); }
async function portResponds(host: string, port: number): Promise<boolean> {
  return new Promise(resolve => { const socket = net.connect({ host, port }); let done = false;
    const finish = (value: boolean) => { if (done) return; done = true; socket.destroy(); resolve(value); };
    socket.setTimeout(500, () => finish(false)); socket.once('error', () => finish(false)); socket.once('connect', () => finish(true));
  });
}
export async function probeLocalHttp(value: string): Promise<NonNullable<LocalServerView['http']>> {
  if (!isLocalHttpUrl(value)) return { codigo: null, tempo_ms: null, erro: 'URL local inválida.' };
  const url = new URL(value); const started = Date.now();
  const attempt = (host: string): Promise<NonNullable<LocalServerView['http']>> => new Promise(resolve => {
    let settled = false;
    const finish = (result: NonNullable<LocalServerView['http']>) => { if (!settled) { settled = true; clearTimeout(timer); resolve(result); } };
    const request = (url.protocol === 'https:' ? https : http).request({
      protocol: url.protocol, hostname: host, port: serverPort(value), path: url.pathname + url.search,
      method: 'HEAD', headers: { Host: url.host, 'User-Agent': 'Octopus-Localhost/0.1' }, agent: false,
    }, response => { response.resume(); finish({ codigo: response.statusCode ?? null, tempo_ms: Date.now() - started, erro: null }); response.destroy(); });
    const timer = setTimeout(() => { request.destroy(); finish({ codigo: null, tempo_ms: null, erro: 'Sem resposta HTTP no tempo limite.' }); }, 1500);
    request.once('error', error => finish({ codigo: null, tempo_ms: null, erro: redactDiagnostics(error.message).slice(0, 300) }));
    request.end();
  });
  const first = await attempt(url.hostname === 'localhost' ? '127.0.0.1' : url.hostname.replace(/^\[|\]$/g, ''));
  return first.codigo === null && url.hostname === 'localhost' ? attempt('::1') : first;
}

export class LocalServerManager {
  private jobs = new Map<string, ServerJob>();
  private exits = new Map<string, LastExit>();
  private logs = new Map<string, string>();
  private busy = new Set<string>();
  private operations = new Map<string, Promise<void>>();
  private inventoryCache: { at: number; promise: Promise<ListenerInventory> } | null = null;
  private closing = false;
  constructor(readonly store: Store, private changed: (id: string) => void = () => {}, private discover = discoverLocalListeners) {}
  get activeCount(): number { return new Set([...this.jobs.keys(), ...this.busy, ...this.operations.keys()]).size; }
  private async operation(id: string, action: () => Promise<void>): Promise<void> {
    if (this.operations.has(id)) throw new Error('Aguarde a operação atual do servidor terminar.');
    const promise = action(); this.operations.set(id, promise);
    try { await promise; } finally { if (this.operations.get(id) === promise) this.operations.delete(id); }
  }
  private inventory(force = false): Promise<ListenerInventory> {
    if (!force && this.inventoryCache && Date.now() - this.inventoryCache.at < 3000) return this.inventoryCache.promise;
    const promise = this.discover(); this.inventoryCache = { at: Date.now(), promise }; return promise;
  }
  private append(id: string, value: string): void {
    const plain = value.replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, '');
    const combined = (this.logs.get(id) ?? '') + plain; const bytes = Buffer.from(combined, 'utf8');
    this.logs.set(id, bytes.length > 64 * 1024 ? bytes.subarray(bytes.length - 64 * 1024).toString('utf8').replace(/^\uFFFD+/, '') : combined);
  }
  private ensureMutable(id: string): void {
    if (this.closing) throw new Error('O Octopus está encerrando.');
    if (this.jobs.has(id) || this.busy.has(id)) throw new Error('Pare o servidor e aguarde a operação terminar antes de alterar ou remover o cadastro.');
  }
  private async directory(projectId: string, input: string): Promise<string> {
    const project = this.store.serverProject(projectId);
    const directory = await canonicalDirectory(input);
    const candidates = [project.caminho_diretorio,...this.store.sessions().filter(session => session.projeto_id === projectId && session.ambiente?.modo === 'isolado').map(session => session.caminho_execucao)];
    for (const candidate of candidates) {
      let root: string; try { root = await canonicalDirectory(candidate); } catch { continue; }
      const relative = path.relative(pathKey(root), pathKey(directory));
      if (relative !== '..' && !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative)) return directory;
    }
    throw new Error('A pasta de execução precisa estar dentro do projeto selecionado ou de um worktree registrado.');
  }
  async save(input: LocalServerInput & { servidor_id?: string }): Promise<LocalServer> {
    if (this.closing) throw new Error('O Octopus está encerrando.');
    const { servidor_id: id, ...fields } = input; const value = localServerInput.parse(fields);
    if (id) { this.ensureMutable(id); if (this.operations.has(id)) throw new Error('Aguarde a operação atual do servidor terminar.'); this.busy.add(id); }
    try {
      parseServerCommand(value.comando);
      value.caminho_execucao = await this.directory(value.projeto_id, value.caminho_execucao);
      if (this.closing) throw new Error('O Octopus está encerrando.');
      const result = this.store.saveLocalServer(value, id); this.changed(result.servidor_id); return result;
    } finally { if (id) this.busy.delete(id); }
  }
  remove(id: string): void { this.ensureMutable(id); if (this.operations.has(id)) throw new Error('Aguarde a operação atual do servidor terminar.'); this.store.deleteLocalServer(id); this.logs.delete(id); this.exits.delete(id); this.changed(id); }
  async suggestions(projectId: string, input: string): Promise<ServerCommandSuggestion[]> {
    const cwd = await this.directory(projectId, input); const file = path.join(cwd, 'package.json');
    try {
      const resolved = await realpath(file); const relative = path.relative(pathKey(cwd), pathKey(resolved));
      if (relative === '..' || relative.startsWith('..' + path.sep) || path.isAbsolute(relative)) return [];
      if ((await stat(file)).size > 512 * 1024) return [];
      const parsed = JSON.parse(await readFile(file, 'utf8'));
      if (!parsed.scripts || typeof parsed.scripts !== 'object') return [];
      return ['dev', 'start', 'serve', 'preview'].filter(name => typeof parsed.scripts[name] === 'string').map(name => ({ nome: name, comando: `npm run ${name}` }));
    } catch { return []; }
  }
  async start(id: string): Promise<void> { await this.operation(id, () => this.startRun(id)); }
  private async startRun(id: string): Promise<void> {
    this.ensureMutable(id); this.busy.add(id);
    try {
      const server = this.store.localServer(id); const cwd = await this.directory(server.projeto_id, server.caminho_execucao);
      if (!isLocalHttpUrl(server.url)) throw new Error('URL local inválida. Edite o cadastro.');
      const port = serverPort(server.url); const inventory = await this.inventory(true);
      if (inventory.portas.some(listener => listener.porta === port) || await portResponds('127.0.0.1', port) || await portResponds('::1', port)) throw new Error(`A porta ${port} já está em uso. Nenhum processo foi encerrado. Use outra porta ou confira o processo em Portas em uso.`);
      const [command, ...args] = parseServerCommand(server.comando); const executable = await resolveServerExecutable(command, cwd);
      if (this.closing) throw new Error('O Octopus está encerrando.');
      const launch = serverSpawnCommand(executable, args);
      const env: NodeJS.ProcessEnv = { ...projectEnvironment(), NO_COLOR: '1' }; delete env.OCTOPUS_DEV_URL; delete env.OCTOPUS_DATA_DIR; delete env.FORCE_COLOR;
      const child = spawn(launch.file, launch.args, { cwd, env, shell: false, windowsHide: true, windowsVerbatimArguments: launch.windowsVerbatimArguments, detached: process.platform !== 'win32', stdio: ['pipe', 'pipe', 'pipe'] });
      child.stdin.on('error', () => {}); child.stdin.end();
      let resolveClosed!: () => void;
      const job: ServerJob = { child, started: new Date().toISOString(), stopping: false, closed: new Promise(resolve => { resolveClosed = resolve; }) };
      this.jobs.set(id, job); this.exits.delete(id); this.logs.set(id, ''); this.append(id, `Iniciando ${server.nome}…\n`);
      const out = new StringDecoder('utf8'); const err = new StringDecoder('utf8');
      child.stdout.on('data', data => this.append(id, out.write(data))); child.stderr.on('data', data => this.append(id, err.write(data)));
      child.once('error', error => { this.exits.set(id, { code: null, error: redactDiagnostics(error.message) }); this.append(id, `\nFalha: ${redactDiagnostics(error.message)}\n`); });
      child.once('close', code => {
        this.append(id, out.end() + err.end()); this.append(id, `\nProcesso ${job.stopping ? 'interrompido' : 'encerrado'} (código ${code ?? 'não informado'}).\n`);
        if (this.jobs.get(id) === job) this.jobs.delete(id);
        this.exits.set(id, { code, error: this.exits.get(id)?.error ?? (!job.stopping && code !== 0 ? `O processo encerrou com código ${code ?? 'não informado'}. Consulte os logs.` : null) });
        this.inventoryCache = null; resolveClosed(); this.changed(id);
      });
      this.changed(id);
      await new Promise<void>((resolve, reject) => { child.once('spawn', resolve); child.once('error', reject); });
    } catch (cause) {
      if (!this.jobs.has(id)) { const error = redactDiagnostics(cause instanceof Error ? cause.message : String(cause)); this.exits.set(id, { code: null, error }); this.append(id, `\nInício recusado: ${error}\n`); this.changed(id); }
      throw cause;
    } finally { this.busy.delete(id); }
  }
  async stop(id: string): Promise<void> { await this.operation(id, () => this.stopRun(id)); }
  async terminateListener(input: ListenerTarget): Promise<void> {
    const target = serverSchemas.encerrar.parse(input);
    if (this.closing) throw new Error('O Octopus está encerrando.');
    await this.operation(`pid:${target.pid}`, async () => {
      try {
        const inventory = await this.inventory(true);
        const row = inventory.portas.find(row => row.pid === target.pid && row.porta === target.porta && row.processo === target.processo && row.inicio_timestamp === target.inicio_timestamp);
        if (!row) throw new Error('O processo mudou ou já encerrou. Atualize a lista e confira novamente.');
        if (this.owned(row)) throw new Error('Use Parar em Meus servidores para encerrar a árvore deste servidor.');
        if (row.bloqueio_encerramento) throw new Error(row.bloqueio_encerramento);
        if (this.closing) throw new Error('O Octopus está encerrando.');
        await terminateExternalListener(target);
      } finally { this.inventoryCache = null; this.changed(`pid:${target.pid}`); }
    });
  }
  private async stopRun(id: string): Promise<void> {
    if (this.busy.has(id)) throw new Error('Aguarde a operação atual do servidor terminar.');
    this.store.localServer(id);
    const job = this.jobs.get(id);
    if (!job) throw new Error('Este servidor não tem um processo ativo iniciado pelo Octopus. Para um processo externo, confira e use Encerrar em Portas em uso.');
    this.busy.add(id); job.stopping = true; this.changed(id);
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      await killProcessTree(job.child);
      await Promise.race([job.closed, new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error('O processo não confirmou o encerramento. Consulte os logs.')), 6000); })]);
    } finally { if (timer) clearTimeout(timer); this.busy.delete(id); this.changed(id); }
  }
  async restart(id: string): Promise<void> { await this.operation(id, async () => { await this.stopRun(id); await this.startRun(id); }); }
  async startForSession(session: Session, input: unknown): Promise<string> {
    if (session.modo_acesso === 'leitura') throw new Error('A sessão permite somente leitura.');
    const value = serverSchemas.agente.parse(input);
    let reply = '';
    await this.operation(`agent:${session.projeto_id}:${serverPort(value.url)}`, async () => {
      if (this.closing) throw new Error('O Octopus está encerrando.');
      const cwd = await this.directory(session.projeto_id, value.directory ?? session.caminho_execucao);
      const sessionRoot = await canonicalDirectory(session.caminho_execucao);
      const relative = path.relative(pathKey(sessionRoot),pathKey(cwd));
      if (relative === '..' || relative.startsWith('..' + path.sep) || path.isAbsolute(relative)) throw new Error('O agente só pode iniciar servidores no ambiente da própria sessão.');
      let definition = this.store.localServers().find(server => server.projeto_id === session.projeto_id && server.url === value.url);
      if (definition) {
        const existing = path.relative(pathKey(sessionRoot),pathKey(definition.caminho_execucao));
        if (existing === '..' || existing.startsWith('..' + path.sep) || path.isAbsolute(existing)) throw new Error('Esta URL pertence a outro ambiente. Escolha outra porta para esta sessão.');
      }
      if (definition && (definition.comando !== value.command || pathKey(definition.caminho_execucao) !== pathKey(cwd)) && !value.restart) throw new Error('Já existe um cadastro para esta URL com outro comando ou pasta. Use restart para atualizar apenas esse servidor do projeto.');
      if (definition && this.jobs.has(definition.servidor_id) && value.restart) await this.stop(definition.servidor_id);
      if (!definition || !this.jobs.has(definition.servidor_id)) {
        definition = await this.save({ ...(definition ? { servidor_id: definition.servidor_id } : {}), nome: value.name, projeto_id: session.projeto_id, caminho_execucao: cwd, comando: value.command, url: value.url });
        await this.start(definition.servidor_id);
      }
      let http: Awaited<ReturnType<typeof probeLocalHttp>> | null = null;
      const deadline = Date.now() + 10000;
      while (this.jobs.has(definition.servidor_id) && Date.now() < deadline && !this.closing) {
        http = await probeLocalHttp(definition.url); if (http.codigo !== null) break;
        await new Promise(resolve => setTimeout(resolve, 300));
      }
      const job = this.jobs.get(definition.servidor_id);
      reply = JSON.stringify({ servidor_id: definition.servidor_id, url: definition.url, pid: job?.child.pid ?? null, estado: !job ? 'falhou' : http?.codigo != null ? 'online' : 'sem_resposta_http', http, logs: this.readLogs(definition.servidor_id).texto.slice(-6000), persistente: Boolean(job), observacao: 'Este processo pertence ao gerenciador Localhost e continua ativo entre mensagens. O status HTTP informado deve ser conferido antes de declarar sucesso.' });
    });
    return reply;
  }
  readLogs(id: string): LocalServerLogs { this.store.localServer(id); return { texto: redactDiagnostics(this.logs.get(id) ?? 'Nenhuma execução registrada nesta abertura do Octopus.'), ativo: this.jobs.has(id) }; }
  private owned(listener: RawListener): string | null {
    for (const [id, job] of this.jobs) if (job.child.pid && [listener.pid, ...listener.ancestrais].includes(job.child.pid)) return id;
    return null;
  }
  async report(): Promise<LocalServersReport> {
    const definitions = this.store.localServers(); const inventory = await this.inventory();
    const listeners = inventory.portas.map(({ ancestrais, ...row }) => ({ ...row, servidor_id: this.owned({ ...row, ancestrais }) }));
    const servers = await Promise.all(definitions.map(async (server): Promise<LocalServerView> => {
      const job = this.jobs.get(server.servidor_id); const exit = this.exits.get(server.servidor_id); const port = serverPort(server.url);
      const matching = listeners.filter(row => row.porta === port); const owned = matching.some(row => row.servidor_id === server.servidor_id);
      const ready = owned || (Boolean(job) && Boolean(inventory.aviso) && (await portResponds('127.0.0.1', port) || await portResponds('::1', port)));
      const state: LocalServerView['estado'] = job ? job.stopping ? 'parando' : ready ? 'online' : Date.now() - new Date(job.started).getTime() < 15000 ? 'iniciando' : 'sem_porta' : matching.length ? 'externo' : exit?.error ? 'falhou' : 'parado';
      const processListeners = job ? matching.filter(row => row.servidor_id === server.servidor_id) : matching;
      return { ...server, estado: state, pid: job?.child.pid ?? matching[0]?.pid ?? null, pid_porta: processListeners[0]?.pid ?? null, gerenciado: Boolean(job), porta: port, inicio_timestamp: job?.started ?? matching[0]?.inicio_timestamp ?? null,
        codigo_saida: exit?.code ?? null, erro: exit?.error ?? null, http: matching.length || ready ? await probeLocalHttp(server.url) : null,
        memoria_bytes: processListeners.length ? processListeners.reduce((sum, row) => sum + (row.memoria_bytes ?? 0), 0) || null : null };
    }));
    return { servidores: servers, portas: listeners, atualizado_em: new Date().toISOString(), aviso: inventory.aviso };
  }
  async shutdown(): Promise<void> {
    this.closing = true;
    await Promise.allSettled([...this.operations.values()]);
    await Promise.allSettled([...this.jobs.keys()].map(id => this.stop(id)));
    if (this.jobs.size) { this.closing = false; throw new Error('Um servidor não confirmou o encerramento. O Octopus precisa permanecer aberto para acompanhar esse processo.'); }
  }
}
