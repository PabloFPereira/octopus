import { query, type Options, type Query } from '@anthropic-ai/claude-agent-sdk';
import { spawn, type ChildProcess } from 'node:child_process';
import type { ModelCatalog, Session } from '../contracts';
import { normalize } from './index';
import type { AgentRunOptions } from './runtime';
import { killProcessTree, type ProcessHandle } from '../processes';
import { redactDiagnostics } from '../security';
import { claudeUsage } from './usage';

export function claudeOptions(executable: string, session: Session): Options {
  const env = { ...process.env }; delete env.ELECTRON_RUN_AS_NODE;
  const reading = session.modo_acesso === 'leitura';
  return {
    pathToClaudeCodeExecutable: executable, cwd: session.caminho_execucao, env,
    model: session.modelo || 'default',
    effort: session.esforco === 'padrao' ? undefined : session.esforco as Options['effort'],
    resume: session.sessao_externa_id ?? undefined,
    permissionMode: reading ? 'dontAsk' : session.modo_acesso === 'direto' ? 'acceptEdits' : 'default',
    tools: reading ? ['Read', 'Glob', 'Grep'] : ['Read', 'Glob', 'Grep', 'Edit', 'Write', 'Bash'],
    settingSources: [], includePartialMessages: true,
    systemPrompt: { type: 'preset', preset: 'claude_code', append: `Diretório de trabalho desta sessão: ${session.caminho_execucao}. Use esse diretório real ao localizar arquivos. Em operações de escrita, informe caminhos absolutos e confirme o resultado da ferramenta antes de declarar a tarefa concluída.` },
    settings: { disableAllHooks: true, permissions: session.modo_acesso === 'aprovacao' ? { ask: ['Edit', 'Write', 'Bash'] } : {} },
    extraArgs: { 'safe-mode': null, 'strict-mcp-config': null },
    mcpServers: {},
  };
}

export function runClaude(options: AgentRunOptions, queryFactory: typeof query = query): ProcessHandle {
  let q: Query | null = null; let child: ChildProcess | null = null; let cancelled = false;
  const controller = new AbortController();
  void (async () => {
    let completed = false; let error: string | null = null;
    try {
      const prompt = (async function* () {
        yield { type: 'user' as const, session_id: options.session.sessao_externa_id ?? '', parent_tool_use_id: null,
          message: { role: 'user' as const, content: options.prompt } };
      })();
      q = queryFactory({ prompt, options: {
        ...claudeOptions(options.executable, options.session), abortController: controller,
        spawnClaudeCodeProcess: value => {
          const spawned = spawn(value.command, value.args, { cwd: value.cwd, env: value.env, signal: value.signal,
            detached: process.platform !== 'win32', windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
          child = spawned; return spawned;
        },
        canUseTool: async (tool, input, control) => {
          const allowed = options.session.modo_acesso === 'direto' || (options.session.modo_acesso === 'aprovacao' && await options.onApproval(tool, input, control.signal));
          return allowed ? { behavior: 'allow', updatedInput: input } : { behavior: 'deny', message: 'Operação recusada pelo usuário ou pela política da sessão.' };
        },
      } });
      let textSize = 0;
      for await (const event of q) {
        if (event.type === 'result') {
          const usage = claudeUsage(event); if (usage) options.onSignal({ type: 'usage', usage });
          completed = event.subtype === 'success' && !event.is_error;
          if (!completed) error = redactDiagnostics('errors' in event ? event.errors.join('\n') : 'O Claude informou falha.');
          const models = Object.keys(event.modelUsage ?? {});
          if (models.length) options.onSignal({ type: 'model', model: models.join(', ').slice(0, 300) });
        }
        for (const signal of normalize('claude', event)) {
          if (signal.type === 'text') { textSize += signal.text.length; if (textSize > 2 * 1024 * 1024) throw new Error('Limite de resposta do Claude excedido.'); }
          options.onSignal(signal);
        }
      }
      if (!completed && !error && !cancelled) error = 'O Claude encerrou sem resultado estruturado de conclusão.';
    } catch (cause) { if (!cancelled) error = redactDiagnostics(cause instanceof Error ? cause.message : String(cause)); }
    finally {
      q?.close();
      if (child) await killProcessTree(child);
      options.onExit({ code: error ? null : 0, cancelled, completed, error });
    }
  })();
  return { cancel: async () => { cancelled = true; controller.abort(); q?.close(); if (child) await killProcessTree(child); } };
}

export async function claudeModels(executable: string, cwd: string): Promise<ModelCatalog> {
  const env = { ...process.env }; delete env.ELECTRON_RUN_AS_NODE;
  const q = query({ prompt: (async function* () { await new Promise<void>(() => {}); })(), options: {
    cwd, env, pathToClaudeCodeExecutable: executable, permissionMode: 'dontAsk', tools: [], settingSources: [], extraArgs: { 'safe-mode': null },
  } });
  const timer = setTimeout(() => q.close(), 12000);
  try {
    const models = await q.supportedModels();
    return { modelos: models.map(model => ({ id: model.value === 'default' ? '' : model.value, nome: model.displayName,
      descricao: model.description, esforcos: model.supportedEffortLevels ?? [], padrao: model.value === 'default' })), aviso: null };
  } catch (cause) { return { modelos: [], aviso: redactDiagnostics(cause instanceof Error ? cause.message : String(cause)) }; }
  finally { clearTimeout(timer); q.close(); }
}
