import { spawn, type ChildProcess, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { StringDecoder } from 'node:string_decoder';
import type { AgentId } from '../contracts';
import { normalize, type NormalizedSignal } from '../agents';
import { redactDiagnostics, projectEnvironment } from '../security';

export interface ProcessResult { code: number | null; cancelled: boolean; completed: boolean; error: string | null }
export interface ProcessHandle { cancel(): Promise<void> }
export function killProcessTree(child: ChildProcess): Promise<void> {
  return new Promise(resolve => {
    if (!child.pid || child.exitCode !== null || child.signalCode !== null) { resolve(); return; }
    if (process.platform === 'win32') {
      const killer = spawn('taskkill.exe', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true, shell: false, stdio: 'ignore' });
      killer.once('close', () => resolve()); killer.once('error', () => { child.kill(); resolve(); });
    } else {
      try { process.kill(-child.pid, 'SIGTERM'); } catch { child.kill(); }
      setTimeout(() => { try { process.kill(-child.pid!, 'SIGKILL'); } catch { /* exited */ } resolve(); }, 1500);
    }
  });
}
export function runProcess(options: {
  executable: string; args: string[]; cwd: string; prompt: string; agent: AgentId;
  onSignal: (signal: NormalizedSignal) => void;
  onExit: (result: ProcessResult) => void;
}): ProcessHandle {
  const env: NodeJS.ProcessEnv = { ...projectEnvironment(), NO_COLOR: '1' };
  if (options.agent === 'simulado') Object.assign(env, { ELECTRON_RUN_AS_NODE: '1' });
  else delete env.ELECTRON_RUN_AS_NODE;
  const child: ChildProcessWithoutNullStreams = spawn(options.executable, options.args, {
    cwd: options.cwd, env, shell: false, windowsHide: true, detached: process.platform !== 'win32', stdio: ['pipe', 'pipe', 'pipe'],
  });
  let buffer = ''; let stderr = ''; let completed = false; let error: string | null = null;
  let cancelled = false; let total = 0; let closed = false; let termination: Promise<void> | null = null;
  const decoder = new StringDecoder('utf8');
  const terminate = (): Promise<void> => {
    if (termination) return termination;
    termination = new Promise(resolve => {
      if (!child.pid) { resolve(); return; }
      if (process.platform === 'win32') {
        const killer = spawn('taskkill.exe', ['/PID', String(child.pid), '/T', '/F'], { shell: false, windowsHide: true, stdio: 'ignore' });
        killer.once('error', () => { child.kill(); resolve(); });
        killer.once('close', () => resolve());
      } else {
        try { process.kill(-child.pid, 'SIGTERM'); } catch { /* already exited */ }
        const timer = setTimeout(() => { try { process.kill(-child.pid!, 'SIGKILL'); } catch { /* exited */ } resolve(); }, 1500);
        timer.unref();
      }
    });
    return termination;
  };
  const line = (value: string) => {
    if (!value.trim()) return;
    try {
      const event: unknown = JSON.parse(value);
      if (!event || typeof event !== 'object' || Array.isArray(event)) throw new Error('Envelope inválido.');
      for (const signal of normalize(options.agent, event)) {
        if (signal.type === 'result') {
          if (!signal.success) error = redactDiagnostics(String(signal.error ?? 'O agente informou falha.')).slice(0, 8192);
          else completed = true;
        }
        options.onSignal(signal);
      }
    } catch (cause) {
      error = cause instanceof SyntaxError ? 'Saída estruturada inválida recebida do agente.' : 'Falha ao processar evento do agente.';
      void terminate();
    }
  };
  child.stdout.on('data', (data: Buffer) => {
    total += data.length;
    if (total > 32 * 1024 * 1024) { error = 'Limite de saída da execução excedido (32 MB).'; void terminate(); return; }
    buffer += decoder.write(data);
    let newline: number;
    while ((newline = buffer.indexOf('\n')) !== -1) { line(buffer.slice(0, newline)); buffer = buffer.slice(newline + 1); }
    if (buffer.length > 1024 * 1024) { error = 'Evento do agente excedeu o limite de 1 MB.'; buffer = ''; void terminate(); }
  });
  child.stderr.on('data', data => { stderr = (stderr + data.toString()).slice(-8192); });
  child.stdin.on('error', () => { /* spawn/close handlers report actual status */ });
  child.once('error', cause => { error = redactDiagnostics(cause.message); });
  child.once('close', async code => {
    closed = true;
    buffer += decoder.end(); if (buffer) line(buffer);
    if (termination) await termination;
    if (!cancelled && !error && (code !== 0 || !completed)) {
      error = code !== 0 ? `O processo encerrou com código ${code}. ${redactDiagnostics(stderr)}`
        : 'Estado indeterminado: o processo encerrou sem sinal estruturado de conclusão.';
    }
    options.onExit({ code, cancelled, completed, error });
  });
  child.stdin.end(options.prompt);
  return { cancel: async () => { if (closed) return; cancelled = true; await terminate(); } };
}
