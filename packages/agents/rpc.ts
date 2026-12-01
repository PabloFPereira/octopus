import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { StringDecoder } from 'node:string_decoder';
import { killProcessTree } from '../processes';
import { projectEnvironment } from '../security';

export interface RpcMessage { id?: number | string; method?: string; params?: any; result?: any; error?: { message: string } }
export class StdioRpc {
  readonly child: ChildProcessWithoutNullStreams;
  readonly closed: Promise<void>;
  private pending = new Map<number, { resolve(value: any): void; reject(error: Error): void; timer: ReturnType<typeof setTimeout> }>();
  private next = 1; private stopped = false;
  constructor(executable: string, args: string[], cwd: string,
    notification: (method: string, params: any) => void = () => {},
    request: (method: string, params: any) => Promise<unknown> = async () => { throw new Error('Solicitação não suportada.'); }) {
    const env = projectEnvironment();
    this.child = spawn(executable, args, { cwd, env, shell: false, windowsHide: true, detached: process.platform !== 'win32', stdio: ['pipe', 'pipe', 'pipe'] });
    const decoder = new StringDecoder('utf8'); let buffer = ''; let bytes = 0;
    const fail = (error: Error) => { for (const item of this.pending.values()) { clearTimeout(item.timer); item.reject(error); } this.pending.clear(); };
    this.child.stdout.on('data', (data: Buffer) => {
      bytes += data.length; buffer += decoder.write(data);
      if (bytes > 32 * 1024 * 1024 || buffer.length > 2 * 1024 * 1024) { fail(new Error('Limite de saída do protocolo Codex excedido.')); void this.stop(); return; }
      let index: number;
      while ((index = buffer.indexOf('\n')) !== -1) {
        const line = buffer.slice(0, index); buffer = buffer.slice(index + 1); if (!line.trim()) continue;
        try {
          const message = JSON.parse(line) as RpcMessage;
          if (message.method && message.id !== undefined) {
            void request(message.method, message.params).then(result => this.write({ id: message.id, result }))
              .catch(error => this.write({ id: message.id, error: { code: -32601, message: error instanceof Error ? error.message : String(error) } }));
          } else if (message.method) notification(message.method, message.params);
          else if (typeof message.id === 'number') {
            const item = this.pending.get(message.id); if (!item) continue;
            clearTimeout(item.timer); this.pending.delete(message.id);
            message.error ? item.reject(new Error(message.error.message)) : item.resolve(message.result);
          }
        } catch { fail(new Error('Evento inválido recebido do app-server Codex.')); void this.stop(); }
      }
    });
    this.child.stderr.resume(); this.child.stdin.on('error', () => {});
    this.child.once('error', fail);
    this.closed = new Promise(resolve => this.child.once('close', () => { this.stopped = true; fail(new Error('O app-server Codex encerrou.')); resolve(); }));
  }
  private write(value: unknown): void { if (!this.stopped && this.child.stdin.writable) this.child.stdin.write(JSON.stringify(value) + '\n'); }
  notify(method: string, params: unknown = {}): void { this.write({ method, params }); }
  call(method: string, params: unknown = {}): Promise<any> {
    if (this.stopped) return Promise.reject(new Error('O app-server Codex não está ativo.'));
    const id = this.next++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { this.pending.delete(id); reject(new Error(`O Codex não respondeu a ${method}.`)); }, 20000);
      this.pending.set(id, { resolve, reject, timer }); this.write({ id, method, params });
    });
  }
  async initialize(experimentalApi = false): Promise<void> {
    await this.call('initialize', { clientInfo: { name: 'octopus', version: '1.2.0' }, capabilities: { experimentalApi } });
    this.notify('initialized');
  }
  async stop(): Promise<void> { if (this.stopped) return; await killProcessTree(this.child); await this.closed; }
}
