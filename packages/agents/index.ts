import { spawn } from 'node:child_process';
import { access } from 'node:fs/promises';
import { delimiter, join } from 'node:path';
import type { AgentAvailability, AgentId, Session, UsageSignal, AgentActivity } from '../contracts';

export type NormalizedSignal = { type: 'text'; text: string } | { type: 'native'; id: string }
  | { type: 'activity'; activity: AgentActivity }
  | { type: 'model'; model: string }
  | { type: 'usage'; usage: UsageSignal }
  | { type: 'result'; success: boolean; error?: string };
export type JsonRecord = Record<string, any>;
export function normalize(agent: AgentId, event: JsonRecord): NormalizedSignal[] {
  if (agent === 'simulado') {
    if (event.type === 'delta' && typeof event.text === 'string') return [{ type: 'text', text: event.text }];
    if (event.type === 'done') return [{ type: 'result', success: true }];
  }
  if (agent === 'codex') {
    if (event.type === 'thread.started' && typeof event.thread_id === 'string') return [{ type: 'native', id: event.thread_id }];
    if (event.type === 'item.completed' && event.item?.type === 'agent_message' && typeof event.item.text === 'string') return [{ type: 'text', text: event.item.text + '\n\n' }];
    if (event.type === 'turn.completed') return [{ type: 'result', success: true }];
    if (event.type === 'turn.failed' || event.type === 'error') return [{ type: 'result', success: false, error: event.error?.message ?? event.message ?? 'O Codex informou uma falha.' }];
  }
  if (agent === 'claude') {
    if (event.type === 'stream_event' && event.event?.type === 'message_stop') return [{ type: 'text', text: '\n\n' }];
    if (event.type === 'system' && event.subtype === 'init') {
      const signals: NormalizedSignal[] = [];
      if (typeof event.session_id === 'string') signals.push({ type: 'native', id: event.session_id });
      if (typeof event.model === 'string') signals.push({ type: 'model', model: event.model });
      return signals;
    }
    if (event.type === 'system' && event.subtype === 'init' && typeof event.session_id === 'string') return [{ type: 'native', id: event.session_id }];
    if (event.type === 'stream_event' && event.event?.type === 'content_block_delta' && event.event.delta?.type === 'text_delta') return [{ type: 'text', text: event.event.delta.text }];
    if (event.type === 'result') return [{ type: 'result', success: !event.is_error && event.subtype === 'success',
      error: event.is_error ? (event.errors?.join('\n') ?? event.result ?? 'O Claude informou uma falha.') : undefined }];
  }
  return [];
}

async function executable(name: string): Promise<string | null> {
  const dirs = (process.env.PATH ?? '').split(delimiter);
  if (process.platform === 'win32') {
    if (process.env.USERPROFILE) dirs.push(join(process.env.USERPROFILE, '.local', 'bin'));
  }
  for (const dir of dirs) {
    // .cmd wrappers require a shell on Windows. This first adapter accepts native .exe only.
    const file = join(dir.replace(/^"|"$/g, ''), name + (process.platform === 'win32' ? '.exe' : ''));
    try { await access(file); return file; } catch { /* next PATH entry */ }
  }
  return null;
}
function capture(file: string, args: string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn(file, args, { windowsHide: true, shell: false, stdio: ['ignore', 'pipe', 'pipe'] });
    let output = ''; let settled = false;
    const timer = setTimeout(() => { child.kill(); finish(new Error('Verificação excedeu 10 segundos.')); }, 10000);
    const finish = (error?: Error) => { if (settled) return; settled = true; clearTimeout(timer); error ? reject(error) : resolve(output); };
    child.stdout.on('data', data => { output = (output + data.toString()).slice(-65536); });
    child.on('error', finish); child.on('close', code => finish(code === 0 ? undefined : new Error(`Código de saída ${code}.`)));
  });
}
export async function detectAgents(): Promise<AgentAvailability[]> {
  const simulated: AgentAvailability = { agente_id: 'simulado', nome: 'Agente simulado', disponivel: true, versao: '1.0', executavel: null, motivo: null,
    capacidades: { streaming: true, retomada: false, aprovacao: false, politica: 'Demonstração local · não acessa arquivos nem provedores' } };
  const agents = await Promise.all((['codex', 'claude'] as const).map(async agente_id => {
    const result: AgentAvailability = { agente_id, nome: agente_id === 'codex' ? 'Codex' : 'Claude Code', disponivel: false,
      versao: null, executavel: null, motivo: 'Executável nativo não encontrado no PATH. Instale pela documentação oficial e reabra o Octopus.',
      capacidades: { streaming: true, retomada: true, aprovacao: true, politica: agente_id === 'codex' ? 'Leitura ou escrita no projeto · aprovação configurável' : 'Leitura ou edição e comandos · aprovação configurável · sem sandbox SO' } };
    result.executavel = await executable(agente_id);
    if (!result.executavel) return result;
    try {
      result.versao = (await capture(result.executavel, ['--version'])).trim();
      const help = await capture(result.executavel, agente_id === 'codex' ? ['app-server', '--help'] : ['--help']);
      const flags = agente_id === 'codex' ? ['--stdio'] : ['--output-format', '--include-partial-messages', '--safe-mode', '--tools', '--permission-mode', '--effort'];
      if (!flags.every(flag => help.includes(flag))) throw new Error('Versão incompatível com este adaptador. Atualize a ferramenta oficial.');
      result.disponivel = true; result.motivo = null;
    } catch (error) { result.motivo = error instanceof Error ? error.message : String(error); }
    return result;
  }));
  return [...agents, simulated];
}

