import { query, createSdkMcpServer, tool, type Options, type Query } from '@anthropic-ai/claude-agent-sdk';
import { z } from 'zod';
import { spawn, type ChildProcess } from 'node:child_process';
import type { ModelCatalog, Session, AgentActivity } from '../contracts';
import { normalize } from './index';
import type { AgentRunOptions } from './runtime';
import { killProcessTree, type ProcessHandle } from '../processes';
import { redactDiagnostics, projectEnvironment } from '../security';
import { claudeUsage } from './usage';
import { developmentInstructions, toolActivity, toolOutput } from './development';

export function claudeOptions(executable: string, session: Session): Options {
  const env = projectEnvironment();
  const reading = session.modo_acesso === 'leitura';
  return {
    pathToClaudeCodeExecutable: executable, cwd: session.caminho_execucao, env,
    model: session.modelo || 'default',
    effort: session.esforco === 'padrao' ? undefined : session.esforco as Options['effort'],
    resume: session.sessao_externa_id ?? undefined,
    permissionMode: reading ? 'dontAsk' : session.modo_acesso === 'direto' ? 'bypassPermissions' : 'default',
    allowDangerouslySkipPermissions: session.modo_acesso === 'direto',
    tools: reading ? ['Read', 'Glob', 'Grep'] : { type: 'preset', preset: 'claude_code' },
    settingSources: ['project'], includePartialMessages: true,
    systemPrompt: { type: 'preset', preset: 'claude_code', append: developmentInstructions(session.caminho_execucao) },
    settings: { disableAllHooks: true, permissions: session.modo_acesso === 'aprovacao' ? { ask: ['Edit', 'Write', 'Bash'] } : {} },
    extraArgs: { 'strict-mcp-config': null },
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
        mcpServers: {
          ...(options.searchContext ? { axon: createSdkMcpServer({ name: 'axon', version: '1.0.0', alwaysLoad: true, tools: [tool('search', 'Consulta rápida e somente leitura ao índice Axon deste projeto. Busque nomes de funções, entidades e arquivos relevantes antes de ler o código completo.', { query: z.string().trim().min(1).max(4000) }, async ({ query: text }) => ({ content: [{ type: 'text' as const, text: await options.searchContext!(text) }] }))] }) } : {}),
          ...(options.startServer ? { octopus: createSdkMcpServer({ name: 'octopus', version: '1.0.0', alwaysLoad: true, tools: [tool('start_server', 'Inicia um comando CLI como servidor local persistente, acompanhado pelo painel Localhost. Apenas URL localhost e pasta dentro deste projeto. restart reinicia somente um servidor anteriormente iniciado pelo Octopus.', { name: z.string().trim().min(1).max(100), command: z.string().trim().min(1).max(4096), url: z.string().max(2048), directory: z.string().max(4096).optional(), restart: z.boolean().optional() }, async input => {
            if (options.session.modo_acesso === 'aprovacao' && !await options.onApproval('Iniciar servidor local', input)) return { isError: true, content: [{ type: 'text' as const, text: 'Operação recusada pelo usuário.' }] };
            return { content: [{ type: 'text' as const, text: await options.startServer!(input) }] };
          })] }) } : {}),
        },
        allowedTools: [...(options.searchContext ? ['mcp__axon__search'] : []), ...(options.startServer ? ['mcp__octopus__start_server'] : [])],
        spawnClaudeCodeProcess: value => {
          const spawned = spawn(value.command, value.args, { cwd: value.cwd, env: value.env, signal: value.signal,
            detached: process.platform !== 'win32', windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
          child = spawned; return spawned;
        },
        canUseTool: options.session.modo_acesso === 'direto' ? undefined : async (tool, input, control) => {
          const allowed = options.session.modo_acesso === 'direto' || (options.session.modo_acesso === 'aprovacao' && await options.onApproval(tool, input, control.signal));
          return allowed ? { behavior: 'allow', updatedInput: input } : { behavior: 'deny', message: 'Operação recusada pelo usuário ou pela política da sessão.' };
        },
      } });
      const activities = new Map<string, AgentActivity>();
      let candidate = ''; let partial = ''; let partialHasTool = false; let finalEmitted = false;
      for await (const event of q) {
        const value = event as any;
        // Text before tool calls is commentary. Keep it out of chat/history;
        // the CLI result is the authoritative final answer, not its analysis.
        if (value.type === 'stream_event') {
          const stream = value.event;
          if (stream.type === 'message_start') { partial = ''; partialHasTool = false; }
          if (stream.type === 'content_block_start' && stream.content_block?.type === 'tool_use') partialHasTool = true;
          if (stream.type === 'content_block_delta' && stream.delta?.type === 'text_delta') partial = (partial + stream.delta.text).slice(-2 * 1024 * 1024);
          if (stream.type === 'message_stop') { candidate = partialHasTool ? '' : partial; partial = ''; }
        }
        if (value.type === 'assistant') for (const block of value.message?.content ?? []) {
          if (block.type === 'text' && !value.parent_tool_use_id) candidate = String(block.text).slice(0, 2 * 1024 * 1024);
          if (block.type === 'tool_use') {
            candidate = '';
            const activity = toolActivity(block.id, block.name, block.input ?? {}); activities.set(block.id, activity);
            options.onSignal({ type: 'activity', activity });
          }
        }
        if (value.type === 'user' && Array.isArray(value.message?.content)) for (const block of value.message.content) if (block.type === 'tool_result') {
          const activity = activities.get(block.tool_use_id);
          if (activity) { options.onSignal({ type: 'activity', activity: { ...activity, estado: block.is_error ? 'falhou' : 'concluida', saida: toolOutput(block.content) } }); activities.delete(block.tool_use_id); }
        }
        if (event.type === 'result') {
          const usage = claudeUsage(event); if (usage) options.onSignal({ type: 'usage', usage });
          completed = event.subtype === 'success' && !event.is_error;
          if (!completed) error = redactDiagnostics('errors' in event ? event.errors.join('\n') : 'O Claude informou falha.');
          const models = Object.keys(event.modelUsage ?? {});
          if (models.length) options.onSignal({ type: 'model', model: models.join(', ').slice(0, 300) });
          const final = typeof value.result === 'string' && value.result.trim() ? value.result : completed ? candidate : '';
          if (final?.trim()) { options.onSignal({ type: 'text', text: final.slice(0, 2 * 1024 * 1024) }); finalEmitted = true; }
        }
        for (const signal of normalize('claude', event)) {
          if (signal.type !== 'text') options.onSignal(signal);
        }
      }
      if (completed && !finalEmitted && candidate.trim()) options.onSignal({ type: 'text', text: candidate });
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
  const env = projectEnvironment();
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
