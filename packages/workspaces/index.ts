import { execFile, spawn, type ChildProcess } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdir, readFile, writeFile, lstat, realpath } from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { Store } from '../persistence';
import type { Session, AppEvent } from '../contracts';
import type { SessionWorkspace, IntegrationJob, WorkspaceReport, ConflictFile } from '../contracts/workspaces';
import { canonicalDirectory, pathKey, pathsOverlap, redactDiagnostics, projectEnvironment } from '../security';
import { killProcessTree } from '../processes';
import { isSessionBusy } from '../contracts/state';

const execute = promisify(execFile);
const terminal = (job: IntegrationJob) => ['integrada','cancelada'].includes(job.estado);
const clean = (text: string) => redactDiagnostics(text).replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, '');
const stamp = () => new Date().toISOString();
const inside = (root: string, target: string) => { const rel = path.relative(pathKey(root), pathKey(target)); return rel !== '..' && !rel.startsWith('..' + path.sep) && !path.isAbsolute(rel); };

export class WorkspaceManager {
  private leases = new Map<string, SessionWorkspace>();
  private busySessions = new Set<string>();
  private workers = new Map<string, Promise<void>>();
  private actions = new Set<string>();
  private children = new Map<string, ChildProcess>();
  private pendingActions = new Set<Promise<void>>();
  private destinationLeases = new Set<string>();
  private closing = false;
  constructor(readonly store: Store, private directory: string, private emit: (event: AppEvent) => void = () => {}) {}
  get activeCount(): number { return this.workers.size + this.actions.size + this.busySessions.size; }
  private async git(cwd: string, args: string[], timeout = 30000): Promise<string> {
    const env = { ...projectEnvironment(), GIT_TERMINAL_PROMPT: '0', GIT_PAGER: 'cat', GIT_MERGE_AUTOEDIT: 'no', GIT_EDITOR: 'true' };
    const result = await execute('git', ['-c','core.hooksPath=' + path.join(this.directory,'disabled-hooks'),'-c','core.fsmonitor=false','-c','commit.gpgsign=false','-c','rerere.enabled=false','-c','merge.autoStash=false','-c','user.name=Octopus','-c','user.email=octopus@localhost',...args], {
      cwd, windowsHide: true, timeout, maxBuffer: 4 * 1024 * 1024,
      env,
    });
    return result.stdout;
  }
  private async repository(cwd: string): Promise<{ root: string; common: string } | null> {
    let root: string;
    try { root = (await this.git(cwd, ['rev-parse','--show-toplevel'])).trim(); }
    catch (error: any) {
      if (error.code === 'ENOENT' || /not a git repository/i.test(String(error.stderr))) return null;
      throw new Error('Não foi possível verificar o repositório Git: ' + clean(String(error.stderr ?? error.message)));
    }
    return { root: await canonicalDirectory(root), common: await canonicalDirectory((await this.git(cwd,['rev-parse','--path-format=absolute','--git-common-dir'])).trim()) };
  }
  private queued(session: string): boolean { return this.store.integrations().some(job => job.sessao_id === session && !terminal(job)); }
  private status(cwd: string): Promise<string> { return this.git(cwd,['status','--porcelain=v1','--untracked-files=normal','--','.',':(glob,exclude)**/.axon/**']); }
  private async ensure(session: Session): Promise<Session> {
    if (this.closing) throw new Error('O Octopus está encerrando.');
    if (session.agente_id === 'simulado') return session;
    const existing = this.store.workspace(session.sessao_id);
    if (existing?.modo === 'isolado') {
      const repo = await this.repository(session.caminho_execucao);
      if (!repo || pathKey(repo.root) !== pathKey(existing.caminho_worktree) || pathKey(repo.common) !== pathKey(existing.git_comum!) || (await this.git(repo.root,['branch','--show-current'])).trim() !== existing.branch) throw new Error('O worktree da sessão foi removido, movido ou mudou de branch. Restaure esse ambiente antes de continuar.');
      return this.store.session(session.sessao_id);
    }
    const project = this.store.serverProject(session.projeto_id);
    const cwd = await canonicalDirectory(project.caminho_diretorio);
    const repo = await this.repository(cwd);
    if (!repo) {
      if (!existing) { const updated = this.store.saveWorkspace({ sessao_id: session.sessao_id, modo: 'compartilhado', caminho_projeto: cwd, caminho_worktree: cwd, subdiretorio: '', raiz_repositorio: null, git_comum: null, branch: null, branch_destino: null, commit_base: null, motivo: 'Pasta sem Git disponível: somente um agente por vez nas pastas sobrepostas.', criado_em: stamp() }); this.emit({ tipo: 'estado', sessao: updated }); }
      return this.store.session(session.sessao_id);
    }
    if ([...this.destinationLeases].some(root => pathsOverlap(root,repo.root))) throw new Error('Aguarde a aplicação da integração antes de preparar outro ambiente deste repositório.');
    if (this.leases.size && [...this.leases.values()].some(value => value.modo === 'compartilhado' && pathsOverlap(value.caminho_worktree,repo.root))) throw new Error('Aguarde a execução compartilhada terminar antes de isolar este repositório.');
    if ((await this.git(repo.root,['status','--porcelain=v1','--untracked-files=normal'])).trim()) throw new Error('O projeto tem alterações locais. Faça um commit ou organize essas alterações antes de criar o ambiente isolado. Nenhum arquivo foi movido ou descartado.');
    const target = (await this.git(repo.root,['branch','--show-current'])).trim();
    if (!target || target.startsWith('octopus/')) throw new Error('Abra o projeto em uma branch de destino, fora de branches octopus/, antes de isolar a sessão.');
    const base = (await this.git(repo.root,['rev-parse','--verify','HEAD^{commit}'])).trim();
    if ((await this.git(repo.root,['ls-files','--stage'])).split('\n').some(line => line.startsWith('160000 '))) throw new Error('Este repositório usa submódulos. Configure um checkout independente com os submódulos antes de usá-lo no Octopus.');
    const worktree = path.join(this.directory,'worktrees',session.sessao_id);
    const branch = `octopus/${session.sessao_id}`;
    await mkdir(path.dirname(worktree),{ recursive: true });
    await mkdir(path.join(this.directory,'disabled-hooks'),{ recursive: true });
    // A deterministic path/branch lets a restart adopt an add completed before SQLite was saved.
    let adopted = false;
    try {
      const previous = await this.repository(worktree);
      adopted = Boolean(previous && pathKey(previous.root) === pathKey(worktree) && pathKey(previous.common) === pathKey(repo.common) && (await this.git(worktree,['branch','--show-current'])).trim() === branch);
      if (!adopted) throw new Error('A pasta reservada já existe e não pertence a esta sessão.');
    } catch (error: any) {
      try { await lstat(worktree); } catch {
        let branchExists = false;
        try { await this.git(repo.root,['show-ref','--verify',`refs/heads/${branch}`]); branchExists = true; } catch { /* new session branch */ }
        await this.git(repo.root,branchExists ? ['worktree','add',worktree,branch] : ['worktree','add','-b',branch,worktree,base],60000); adopted = true;
      }
      if (!adopted) throw error;
    }
    const subdirectory = path.relative(repo.root,cwd);
    const messages = this.store.messages(session.sessao_id);
    const activeExecution = isSessionBusy(session.estado) ? messages.at(-1)?.execucao_id : null;
    const value: SessionWorkspace = { sessao_id: session.sessao_id, modo: 'isolado', caminho_projeto: cwd, caminho_worktree: await canonicalDirectory(worktree), subdiretorio: subdirectory, raiz_repositorio: repo.root, git_comum: repo.common, branch, branch_destino: target, commit_base: base, motivo: null, criado_em: stamp(), retomar_historico: messages.some(row => row.papel === 'usuario' && row.execucao_id !== activeExecution) };
    const updated = this.store.saveWorkspace(value); this.emit({ tipo: 'estado', sessao: updated });
    return updated;
  }
  async prepare(id: string): Promise<Session> {
    if (this.busySessions.has(id) || this.leases.has(id) || isSessionBusy(this.store.session(id).estado) || this.queued(id)) throw new Error('Aguarde a execução ou integração desta sessão.');
    this.busySessions.add(id);
    try { return await this.ensure(this.store.session(id)); } finally { this.busySessions.delete(id); }
  }
  async acquire(session: Session): Promise<{ session: Session; release: () => void }> {
    if (this.busySessions.has(session.sessao_id) || this.leases.has(session.sessao_id) || this.queued(session.sessao_id)) throw new Error('Esta sessão possui uma execução ou integração pendente. Conclua ou cancele antes de continuar.');
    this.busySessions.add(session.sessao_id);
    try {
      const updated = await this.ensure(session);
      const workspace = updated.ambiente;
      if (workspace) {
        if ([...this.destinationLeases].some(root => pathsOverlap(root,workspace.caminho_worktree))) throw new Error('Aguarde a integração que está atualizando esta pasta de destino.');
        for (const other of this.leases.values()) if ((workspace.modo === 'compartilhado' || other.modo === 'compartilhado') && pathsOverlap(workspace.caminho_worktree,other.caminho_worktree)) throw new Error('Outro agente está usando esta pasta compartilhada. Aguarde a conclusão; projetos Git usam worktrees para permitir trabalho em paralelo.');
        this.leases.set(session.sessao_id,workspace);
      }
      return { session: updated, release: () => { this.leases.delete(session.sessao_id); } };
    } finally { this.busySessions.delete(session.sessao_id); }
  }
  private async commands(session: Session): Promise<string[]> {
    const saved = this.store.integrationCommands(session.projeto_id); if (saved !== null) return saved;
    try {
      const scripts = JSON.parse(await readFile(path.join(session.caminho_execucao,'package.json'),'utf8')).scripts ?? {};
      return scripts.check ? ['npm run check'] : scripts.test ? ['npm test'] : [];
    } catch { return []; }
  }
  async report(id: string): Promise<WorkspaceReport> {
    const session = this.store.session(id); const environment = this.store.workspace(id);
    return { ambiente: environment, comandos: await this.commands(session), integracoes: this.store.integrations().filter(job => job.sessao_id === id || (environment?.git_comum && job.repo_chave === pathKey(environment.git_comum))) };
  }
  configure(id: string, commands: string[]): void {
    const session = this.store.session(id);
    this.store.saveIntegrationCommands(session.projeto_id,commands);
    this.emit({ tipo: 'integracao', sessao_id: id });
  }
  private save(job: IntegrationJob): void {
    let previous: IntegrationJob | null = null; try { previous = this.store.integration(job.integracao_id); } catch { /* first insert */ }
    if (previous && terminal(previous) && !terminal(job)) throw new Error('Esta integração já foi encerrada.');
    this.store.saveIntegration(job); this.emit({ tipo: 'integracao', sessao_id: job.sessao_id });
  }
  async enqueue(id: string): Promise<IntegrationJob> {
    const session = this.store.session(id);
    if (session.modo_acesso === 'leitura') throw new Error('Permita edições nesta sessão antes de preparar uma integração.');
    if (this.closing || this.busySessions.has(id) || this.leases.has(id) || isSessionBusy(session.estado) || this.queued(id)) throw new Error('Aguarde ou cancele a execução/integração desta sessão.');
    const commands = await this.commands(session);
    if (!commands.length) throw new Error('Configure pelo menos um comando de validação antes de integrar.');
    // Reserve before any Git mutation; agent startup uses this same reservation.
    if (this.busySessions.has(id) || this.leases.has(id) || this.queued(id)) throw new Error('A sessão está ocupada.');
    this.busySessions.add(id);
    try {
      const prepared = await this.ensure(session); const workspace = prepared.ambiente;
      if (workspace?.modo !== 'isolado') throw new Error('A integração requer um repositório Git com ambiente isolado.');
      const cwd = workspace.caminho_worktree;
      if ((await this.git(cwd,['diff','--name-only','--diff-filter=U'])).trim()) throw new Error('Resolva os conflitos da branch da sessão antes de enfileirar.');
      const files = (await this.git(cwd,['ls-files','--others','--exclude-standard','-z'])).split('\0').filter(Boolean);
      if (files.length > 2000) throw new Error('Há mais de 2.000 arquivos novos. Revise o .gitignore antes de criar o snapshot.');
      if ((await this.status(cwd)).trim()) {
        await this.git(cwd,['add','-A','--','.',':(glob,exclude)**/.axon/**']);
        await this.git(cwd,['commit','--no-verify','-m',`Octopus: snapshot da sessão ${id}`],60000);
      }
      const source = (await this.git(cwd,['rev-parse','HEAD'])).trim();
      const job: IntegrationJob = { integracao_id: randomUUID(), sessao_id: id, repo_chave: pathKey(workspace.git_comum!), estado: 'aguardando', branch_origem: workspace.branch!, branch_destino: workspace.branch_destino!, origem_sha: source, destino_sha: null, candidato_sha: null, caminho_candidato: null, tentativas: [], comandos: commands, arquivos: [], conflitos: [], diff: '', logs: '', erro: null, criado_em: stamp(), atualizado_em: stamp() };
      this.save(job); this.kick(job.repo_chave); return job;
    } finally { this.busySessions.delete(id); }
  }
  private head(repo: string): IntegrationJob | undefined { return this.store.integrations().find(job => job.repo_chave === repo && !terminal(job)); }
  private kick(repo: string): void {
    if (this.closing || this.workers.has(repo)) return;
    const job = this.head(repo); if (!job || job.estado !== 'aguardando') return;
    const worker = this.build(job).catch(error => { const current = this.store.integration(job.integracao_id); if (!terminal(current)) { current.estado = this.closing ? 'interrompida' : 'falhou'; current.erro = clean(String(error instanceof Error ? error.message : error)).slice(-12000); this.save(current); } });
    this.workers.set(repo,worker);
    void worker.finally(() => { this.workers.delete(repo); this.kick(repo); });
  }
  private workspace(job: IntegrationJob): SessionWorkspace {
    const workspace = this.store.workspace(job.sessao_id);
    if (!workspace || workspace.modo !== 'isolado' || pathKey(workspace.git_comum!) !== job.repo_chave) throw new Error('Ambiente da integração inválido.');
    return workspace;
  }
  private async unchangedSource(job: IntegrationJob): Promise<void> {
    const workspace = this.workspace(job);
    await this.ensure(this.store.session(job.sessao_id));
    if ((await this.git(workspace.caminho_worktree,['rev-parse','HEAD'])).trim() !== job.origem_sha || (await this.status(workspace.caminho_worktree)).trim()) throw new Error('A branch da sessão mudou após o snapshot. Cancele esta integração e prepare uma nova para revisar essas mudanças.');
  }
  private assertRunning(job: IntegrationJob): void { if (this.closing || terminal(this.store.integration(job.integracao_id))) throw new Error('Integração interrompida.'); }
  private async build(job: IntegrationJob): Promise<void> {
    this.assertRunning(job); await this.unchangedSource(job);
    const workspace = this.workspace(job);
    job.estado = 'preparando'; job.erro = null; job.diff = ''; job.logs = ''; job.conflitos = []; this.save(job);
    const root = workspace.raiz_repositorio!;
    job.destino_sha = (await this.git(root,['rev-parse',`refs/heads/${job.branch_destino}^{commit}`])).trim();
    const candidate = path.join(this.directory,'integrations',job.integracao_id,randomUUID());
    if (job.tentativas.length >= 10) throw new Error('Limite de dez tentativas atingido. Cancele e prepare uma nova integração.');
    await mkdir(path.dirname(candidate),{ recursive: true });
    job.caminho_candidato = candidate; job.tentativas.push(candidate); this.save(job);
    await this.git(root,['worktree','add','--detach',candidate,job.destino_sha],60000);
    this.assertRunning(job);
    try { await this.git(candidate,['merge','--no-ff','--no-commit','--no-edit',job.origem_sha],60000); }
    catch (error) {
      job.conflitos = (await this.git(candidate,['diff','--name-only','--diff-filter=U','-z'])).split('\0').filter(Boolean);
      if (!job.conflitos.length) throw error;
      job.estado = 'conflito'; job.erro = 'Escolha a resolução dos arquivos em conflito. A branch de destino permanece intacta.'; this.save(job); return;
    }
    let merging = false;
    try { await this.git(candidate,['rev-parse','--verify','MERGE_HEAD']); merging = true; } catch { /* already merged */ }
    if (merging) await this.git(candidate,['commit','--no-verify','-m',`Octopus: integrar ${job.branch_origem} em ${job.branch_destino}`],60000);
    await this.validate(job);
  }
  private async validate(job: IntegrationJob): Promise<void> {
    this.assertRunning(job); const candidate = job.caminho_candidato!;
    job.candidato_sha = (await this.git(candidate,['rev-parse','HEAD'])).trim();
    job.arquivos = (await this.git(candidate,['diff','--name-status',job.destino_sha!,job.candidato_sha,'--'])).split('\n').filter(Boolean);
    const diff = await this.git(candidate,['diff','--no-ext-diff','--no-textconv',job.destino_sha!,job.candidato_sha,'--']);
    if (diff.length > 300000) throw new Error('O diff excede o limite de revisão (300.000 caracteres). Divida as alterações em integrações menores.');
    job.diff = clean(diff);
    job.estado = 'validando'; job.logs = ''; job.erro = null; this.save(job);
    for (const command of job.comandos) {
      this.assertRunning(job);
      job.logs += `\n> ${command}\n`; this.save(job);
      await this.command(job,command,path.join(candidate,this.workspace(job).subdiretorio));
      this.assertRunning(job);
    }
    if ((await this.git(candidate,['rev-parse','HEAD'])).trim() !== job.candidato_sha || (await this.status(candidate)).trim()) throw new Error('A validação modificou arquivos ou commits. Revise o ambiente candidato e prepare uma nova validação.');
    await this.git(candidate,['diff','--check',job.destino_sha!,job.candidato_sha,'--']);
    this.assertRunning(job); job.estado = 'revisao'; this.save(job);
  }
  private async command(job: IntegrationJob, command: string, cwd: string): Promise<void> {
    await new Promise<void>((resolve,reject) => {
      const env = projectEnvironment();
      const child = spawn(command,{ cwd, env, shell: true, windowsHide: true, detached: process.platform !== 'win32', stdio: ['ignore','pipe','pipe'] });
      this.children.set(job.integracao_id,child); let error: Error | null = null;
      const timer = setTimeout(() => { error = new Error('O comando excedeu cinco minutos.'); void killProcessTree(child); },300000);
      const append = (buffer: Buffer) => { job.logs = (job.logs + clean(buffer.toString())).slice(-64000); if (!terminal(this.store.integration(job.integracao_id))) this.save(job); };
      child.stdout?.on('data',append); child.stderr?.on('data',append);
      child.once('error',cause => { error = cause; });
      child.once('close',code => {
        clearTimeout(timer); this.children.delete(job.integracao_id);
        if (error || code !== 0) reject(error ?? new Error(`Validação falhou (saída ${code}): ${command}`)); else resolve();
      });
    });
  }
  private async action(id: string, task: (job: IntegrationJob) => Promise<void>): Promise<void> {
    const job = this.store.integration(id);
    if (this.closing || this.actions.has(job.repo_chave) || this.workers.has(job.repo_chave)) throw new Error('Aguarde a operação atual desta fila.');
    if (this.head(job.repo_chave)?.integracao_id !== id) throw new Error('Esta integração não é a primeira da fila.');
    this.actions.add(job.repo_chave);
    const pending = task(job); this.pendingActions.add(pending);
    try { await pending; } finally { this.pendingActions.delete(pending); this.actions.delete(job.repo_chave); this.kick(job.repo_chave); }
  }
  async approve(id: string): Promise<void> {
    await this.action(id,async job => {
      if (job.estado !== 'revisao' || !job.candidato_sha || !job.destino_sha) throw new Error('A integração precisa estar validada e pronta para revisão.');
      await this.unchangedSource(job);
      const workspace = this.workspace(job); const root = workspace.raiz_repositorio!;
      if ([...this.leases.values()].some(value => value.modo === 'compartilhado' && pathsOverlap(value.caminho_worktree,root))) throw new Error('Aguarde o agente que está usando a pasta original.');
      this.destinationLeases.add(pathKey(root));
      try {
      const repository = await this.repository(root);
      if (!repository || pathKey(repository.common) !== job.repo_chave || (await this.git(root,['branch','--show-current'])).trim() !== job.branch_destino) throw new Error('A pasta original mudou de branch ou repositório. Restaure a branch de destino antes de integrar.');
      const current = (await this.git(root,['rev-parse','HEAD'])).trim();
      if (current !== job.destino_sha) { job.estado = 'aguardando'; job.erro = 'O destino avançou. A integração será reconstruída e testada; revise novamente antes de aplicar.'; this.save(job); return; }
      if ((await this.git(root,['status','--porcelain=v1','--untracked-files=normal'])).trim()) throw new Error('A pasta de destino tem alterações locais. Organize-as antes de integrar; o Octopus não descarta nem guarda seus arquivos automaticamente.');
      if ((await this.git(job.caminho_candidato!,['rev-parse','HEAD'])).trim() !== job.candidato_sha || (await this.git(job.caminho_candidato!,['status','--porcelain=v1','--untracked-files=normal'])).trim()) throw new Error('O candidato mudou após a validação. Execute a validação novamente.');
      job.estado = 'integrando'; this.save(job);
      try {
        this.assertRunning(job);
        await this.git(root,['merge','--ff-only','--no-edit',job.candidato_sha],60000);
        job.estado = 'integrada'; job.erro = null; this.save(job);
      } catch (error) { job.estado = 'falhou'; job.erro = clean(String(error instanceof Error ? error.message : error)); this.save(job); throw error; }
      } finally { this.destinationLeases.delete(pathKey(root)); }
    });
  }
  async retry(id: string): Promise<void> {
    await this.action(id,async job => {
      if (!['falhou','interrompida','revisao','conflito'].includes(job.estado)) throw new Error('Esta integração ainda está em execução.');
      const commands = await this.commands(this.store.session(job.sessao_id));
      if (!commands.length) throw new Error('Configure ao menos um comando de validação.');
      job.comandos = commands;
      job.estado = 'aguardando'; job.erro = null; this.save(job);
    });
  }
  async cancel(id: string): Promise<void> {
    const job = this.store.integration(id);
    if (terminal(job)) return;
    if (job.estado === 'integrando' || this.actions.has(job.repo_chave)) throw new Error('Aguarde a operação atual antes de cancelar.');
    job.estado = 'cancelada'; job.erro = null; this.save(job);
    const child = this.children.get(id); if (child) await killProcessTree(child);
    this.kick(job.repo_chave);
  }
  private async conflictJob(id: string, file: string): Promise<{ job: IntegrationJob; target: string }> {
    const job = this.store.integration(id);
    if (job.estado !== 'conflito' || !job.caminho_candidato || !job.conflitos.includes(file)) throw new Error('Este arquivo não está em conflito nesta integração.');
    const root = await canonicalDirectory(job.caminho_candidato); const target = path.resolve(root,file);
    if (!inside(root,target) || target === root || file.split(/[\\/]/).some(part => part.toLowerCase() === '.git')) throw new Error('Caminho de conflito inválido.');
    const parent = await realpath(path.dirname(target)); if (!inside(root,parent)) throw new Error('O conflito aponta para fora do ambiente candidato.');
    return { job, target };
  }
  async conflict(id: string, file: string): Promise<ConflictFile> {
    const { target } = await this.conflictJob(id,file);
    try {
      const info = await lstat(target); if (info.isSymbolicLink() || !info.isFile() || info.size > 512000) return { caminho: file, conteudo: null, binario: true };
      const buffer = await readFile(target); const binary = buffer.includes(0);
      return { caminho: file, conteudo: binary ? null : buffer.toString('utf8'), binario: binary };
    } catch { return { caminho: file, conteudo: null, binario: true }; }
  }
  async resolve(id: string, file: string, choice: 'destino' | 'sessao' | 'manual', content?: string): Promise<void> {
    await this.action(id,async () => {
      const { job, target } = await this.conflictJob(id,file); const cwd = job.caminho_candidato!;
      if (choice === 'manual') {
        if (content === undefined || /^(?:<{7}|={7}|>{7})(?:\s|$)/m.test(content)) throw new Error('Remova os marcadores de conflito antes de salvar a resolução.');
        try { if ((await lstat(target)).isSymbolicLink()) throw new Error('Não é permitido editar um link simbólico.'); } catch (error: any) { if (error.code !== 'ENOENT') throw error; }
        await writeFile(target,content,'utf8'); await this.git(cwd,['add','--',file]);
      } else {
        const stage = choice === 'destino' ? '2' : '3';
        const entries = await this.git(cwd,['ls-files','--unmerged','--',file]);
        if (!entries.split('\n').some(line => line.split('\t')[0]?.endsWith(` ${stage}`))) await this.git(cwd,['rm','--force','--',file]);
        else { await this.git(cwd,['checkout',choice === 'destino' ? '--ours' : '--theirs','--',file]); await this.git(cwd,['add','--',file]); }
      }
      job.conflitos = (await this.git(cwd,['diff','--name-only','--diff-filter=U','-z'])).split('\0').filter(Boolean); this.save(job);
    });
  }
  async validateResolution(id: string): Promise<void> {
    await this.action(id,async job => {
      if (job.estado !== 'conflito' || !job.caminho_candidato) throw new Error('Esta integração não está aguardando resolução.');
      job.conflitos = (await this.git(job.caminho_candidato,['diff','--name-only','--diff-filter=U','-z'])).split('\0').filter(Boolean);
      this.save(job);
      if (job.conflitos.length) throw new Error('Resolva todos os conflitos antes de validar.');
      await this.unchangedSource(job);
      await this.git(job.caminho_candidato,['diff','--cached','--check']);
      await this.git(job.caminho_candidato,['commit','--no-verify','-m',`Octopus: resolução revisada da integração ${id}`],60000);
      // Run asynchronously so the renderer can show output and cancel a long test.
      job.estado = 'validando'; this.save(job);
      const worker = this.validate(job).catch(error => { if (!terminal(this.store.integration(id))) { job.estado = this.closing ? 'interrompida' : 'falhou'; job.erro = clean(String(error instanceof Error ? error.message : error)); this.save(job); } });
      this.workers.set(job.repo_chave,worker); void worker.finally(() => { this.workers.delete(job.repo_chave); this.kick(job.repo_chave); });
    });
  }
  async reconcile(): Promise<void> {
    for (const job of this.store.integrations()) {
      if (!['preparando','validando','integrando'].includes(job.estado)) continue;
      if (job.estado === 'integrando' && job.candidato_sha) {
        try { await this.git(this.workspace(job).raiz_repositorio!,['merge-base','--is-ancestor',job.candidato_sha,`refs/heads/${job.branch_destino}`]); job.estado = 'integrada'; job.erro = null; this.save(job); continue; } catch { /* review on restart */ }
      }
      job.estado = 'interrompida'; job.erro = 'O aplicativo foi encerrado durante esta integração. Revise e repita a validação.'; this.save(job);
    }
    // Pending jobs require an explicit retry after a restart; no commands run on startup.
    for (const job of this.store.integrations()) if (job.estado === 'aguardando') { job.estado = 'interrompida'; job.erro = 'Fila restaurada. Retome quando quiser executar as validações.'; this.save(job); }
  }
  async shutdown(): Promise<void> {
    this.closing = true;
    await Promise.allSettled([...this.children.values()].map(child => killProcessTree(child)));
    await Promise.allSettled([...this.pendingActions]);
    await Promise.allSettled([...this.workers.values()]);
    const deadline = Date.now() + 65000;
    while (this.busySessions.size && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve,40));
    if (this.busySessions.size) throw new Error('A preparação de um ambiente ainda está em execução. Aguarde antes de sair.');
    await this.reconcile();
  }
}
