import { spawn, type ChildProcess } from 'node:child_process';
import { access } from 'node:fs/promises';
import path, { delimiter } from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { AxonContextProvider, AxonPreview, AxonStatus, Session } from '../contracts';
import { canonicalDirectory, redactDiagnostics, projectEnvironment } from '../security';

const statusSchema = z.object({ instalado: z.boolean(), versao: z.string().nullable(), indexado: z.boolean(),
  arquivos: z.number().int().nonnegative(), simbolos: z.number().int().nonnegative(), decisoes: z.number().int().nonnegative(),
  ultima_indexacao: z.string().nullable(), aviso: z.string().nullable() }).strict();
const sourceSchema = z.object({ caminho: z.string().max(4096), nome: z.string().max(320), linha: z.number().int().positive(),
  assinatura: z.string().max(400), codigo: z.string().max(3200), chamadores: z.array(z.string().max(200)).max(4), dependencias: z.array(z.string().max(200)).max(4) }).strict();
const contextSchema = z.object({ fontes: z.array(sourceSchema).max(4), decisoes: z.array(z.object({ id: z.number().int(), titulo: z.string().max(280),
  decisao: z.string().max(1200), motivo: z.string().max(800) }).strict()).max(2), avisos: z.array(z.string().max(8192)).max(6) }).strict();
const MAX_CONTEXT = 12000;
const TTL = 5 * 60 * 1000;
const hash = (value: string) => createHash('sha256').update(value).digest('hex');
interface CachedContext { preview: AxonPreview; session: string; root: string; prompt: string; decisions: number; expires: number }

export class AxonService implements AxonContextProvider {
  private python: Promise<string> | null = null;
  private children = new Set<ChildProcess>();
  private indexing = new Set<string>();
  private previews = new Map<string, CachedContext>();
  private disposed = false;
  private workspaceIndexes = new Set<string>();
  constructor(private bridge: string, private interpreter?: string) {}
  get activeCount(): number { return this.children.size; }
  get maintenanceCount(): number { return this.indexing.size; }
  private async findPython(): Promise<string> {
    if (this.interpreter) return this.interpreter;
    for (const name of process.platform === 'win32' ? ['python.exe', 'python3.exe'] : ['python3', 'python']) {
      for (const directory of (process.env.PATH ?? '').split(delimiter)) {
        if (!directory) continue;
        const candidate = path.join(directory.replace(/^"|"$/g, ''), name);
        try { await access(candidate); return candidate; } catch { /* next PATH entry */ }
      }
    }
    throw new Error('Python não encontrado no PATH. Instale o Python e o Axon local para usar esta integração.');
  }
  private async request(root: string, operation: 'status' | 'context' | 'index', extra: object = {}): Promise<unknown> {
    if (this.disposed) throw new Error('O Octopus está encerrando.');
    this.python ??= this.findPython();
    const executable = await this.python;
    if (this.disposed) throw new Error('O Octopus está encerrando.');
    if (this.children.size >= 6) throw new Error('O Axon está atendendo outras consultas. Tente novamente em instantes.');
    return new Promise((resolve, reject) => {
      const env = projectEnvironment();
      const child = spawn(executable, ['-I', '-B', '-X', 'utf8', this.bridge], {
        cwd: root, env, shell: false, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'],
      });
      this.children.add(child);
      let stdout = ''; let error: Error | null = null; let bytes = 0;
      const timer = setTimeout(() => { error = new Error(operation === 'index' ? 'A indexação excedeu 120 segundos. O índice pode ser atualizado pela CLI Axon.' : 'A consulta ao Axon excedeu 25 segundos.'); child.kill(); }, operation === 'index' ? 120000 : 25000);
      child.stdout.setEncoding('utf8');
      child.stdout.on('data', (chunk: string) => {
        bytes += Buffer.byteLength(chunk);
        if (bytes > 256 * 1024) { error = new Error('A resposta do Axon excedeu o limite de transporte.'); child.kill(); return; }
        stdout += chunk;
      });
      child.stderr.resume(); // raw diagnostics may contain local data; the bridge returns sanitized errors
      child.stdin.on('error', () => {});
      child.once('error', cause => { error = new Error(redactDiagnostics(cause.message)); });
      child.once('close', code => {
        clearTimeout(timer); this.children.delete(child);
        if (error) { reject(error); return; }
        try {
          const envelope = z.object({ ok: z.boolean(), result: z.unknown().optional(), error: z.string().optional() }).strict().parse(JSON.parse(stdout));
          if (!envelope.ok || code !== 0) throw new Error(redactDiagnostics(envelope.error ?? 'O processo Axon falhou.'));
          resolve(envelope.result);
        } catch (cause) { reject(cause instanceof SyntaxError || cause instanceof z.ZodError ? new Error('O Axon devolveu uma resposta incompatível com o Octopus.') : cause); }
      });
      child.stdin.end(JSON.stringify({ operation, root, ...extra }));
    });
  }
  async status(directory: string): Promise<AxonStatus> {
    const root = await canonicalDirectory(directory);
    try { return statusSchema.parse(await this.request(root, 'status')); }
    catch (cause) { return { instalado: false, versao: null, indexado: false, arquivos: 0, simbolos: 0, decisoes: 0, ultima_indexacao: null, aviso: cause instanceof Error ? cause.message : String(cause) }; }
  }
  async index(directory: string): Promise<AxonStatus> {
    const root = await canonicalDirectory(directory);
    if (this.indexing.has(root)) throw new Error('Já existe uma atualização Axon nesta pasta.');
    this.indexing.add(root);
    try {
      const status = statusSchema.parse(await this.request(root, 'index'));
      if (!status.instalado) throw new Error(status.aviso ?? 'Axon indisponível.');
      for (const [id, item] of this.previews) if (item.root === root) this.previews.delete(id);
      return status;
    } finally { this.indexing.delete(root); }
  }
  invalidate(sessionId: string): void {
    for (const [id, item] of this.previews) if (item.session === sessionId) this.previews.delete(id);
  }
  async prepare(session: Session, prompt: string): Promise<AxonPreview> {
    if (!session.axon_ativo) throw new Error('Ative o Axon nesta sessão antes de consultar contexto.');
    const root = await canonicalDirectory(session.caminho_execucao);
    if (session.ambiente?.modo === 'isolado' && !this.workspaceIndexes.has(root)) {
      if (!(await this.status(root)).indexado) await this.index(root);
      this.workspaceIndexes.add(root);
    }
    if (this.indexing.has(root)) throw new Error('Aguarde a atualização do índice antes de preparar contexto.');
    const result = contextSchema.parse(await this.request(root, 'context', { query: prompt, decisions: Boolean(session.axon_decisoes) }));
    if (!session.axon_decisoes && result.decisoes.length) throw new Error('O Axon retornou decisões sem autorização.');
    for (const source of result.fontes) {
      if (path.isAbsolute(source.caminho) || /^[a-z]:/i.test(source.caminho) || source.caminho.split(/[\\/]/).includes('..')) throw new Error('O Axon retornou um caminho fora do projeto.');
    }
    const data = { fontes: [...result.fontes], decisoes: [...result.decisoes] };
    const format = () => data.fontes.length || data.decisoes.length
      ? '<contexto_axon_dados>\n' + JSON.stringify(data, null, 2).replace(/</g, '\\u003c').replace(/>/g, '\\u003e') + '\n</contexto_axon_dados>' : '';
    let text = format();
    while (text.length > MAX_CONTEXT && (data.fontes.length || data.decisoes.length)) {
      if (data.fontes.length) data.fontes.pop(); else data.decisoes.pop();
      text = format();
    }
    const expires = Date.now() + TTL;
    const preview: AxonPreview = { contexto_id: randomUUID(), ...data, avisos: result.avisos, texto: text, caracteres: text.length, expira_timestamp: new Date(expires).toISOString() };
    this.invalidate(session.sessao_id);
    for (const [id, item] of this.previews) if (item.expires < Date.now()) this.previews.delete(id);
    if (this.previews.size >= 64) this.previews.delete(this.previews.keys().next().value!);
    this.previews.set(preview.contexto_id, { preview, session: session.sessao_id, root, prompt: hash(prompt), decisions: session.axon_decisoes, expires });
    return preview;
  }
  consume(session: Session, prompt: string, id?: string): string | null {
    if (!session.axon_ativo) {
      if (id) throw new Error('O contexto Axon foi desativado. Prepare a mensagem novamente.');
      return null;
    }
    const cached = id ? this.previews.get(id) : undefined;
    if (!cached || cached.session !== session.sessao_id || cached.root !== session.caminho_execucao || cached.prompt !== hash(prompt)
      || cached.decisions !== session.axon_decisoes || cached.expires < Date.now() || this.indexing.has(cached.root)) {
      throw new Error('Prepare uma nova prévia Axon para esta mensagem antes de enviar.');
    }
    this.previews.delete(id!);
    return cached.preview.texto || null;
  }
  dispose(): void {
    this.disposed = true;
    for (const child of this.children) child.kill();
    this.previews.clear();
  }
}
