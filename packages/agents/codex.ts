import type { ModelCatalog, Session } from '../contracts';
import type { AgentRunOptions } from './runtime';
import type { ProcessHandle } from '../processes';
import { StdioRpc } from './rpc';
import { redactDiagnostics } from '../security';
import { codexUsage } from './usage';

export const codexServerArguments = ['app-server', '--stdio', '-c', 'mcp_servers={}'];
export function codexPolicy(session: Session) {
  return { sandbox: session.modo_acesso === 'leitura' ? 'read-only' : 'workspace-write',
    approvalPolicy: session.modo_acesso === 'aprovacao' ? 'untrusted' : 'never', approvalsReviewer: 'user' };
}
async function readModels(rpc: StdioRpc): Promise<ModelCatalog> {
  const models: ModelCatalog['modelos'] = []; let cursor: string | null = null;
  for (let page = 0; page < 10; page++) {
    const result = await rpc.call('model/list', { cursor, limit: 100, includeHidden: false });
    for (const model of result.data ?? []) models.push({ id: model.model ?? model.id, nome: model.displayName, descricao: model.description,
      esforcos: (model.supportedReasoningEfforts ?? []).map((value: any) => value.reasoningEffort), padrao: model.isDefault });
    cursor = result.nextCursor; if (!cursor) break;
  }
  return { modelos: models, aviso: null };
}
export async function codexModels(executable: string, cwd: string): Promise<ModelCatalog> {
  const rpc = new StdioRpc(executable, codexServerArguments, cwd);
  try { await rpc.initialize(); return await readModels(rpc); }
  catch (cause) { return { modelos: [], aviso: redactDiagnostics(cause instanceof Error ? cause.message : String(cause)) }; }
  finally { await rpc.stop(); }
}
export function runCodex(options: AgentRunOptions, createRpc: (...args: ConstructorParameters<typeof StdioRpc>) => StdioRpc = (...args) => new StdioRpc(...args)): ProcessHandle {
  let cancelled = false; let completed = false; let error: string | null = null;
  const items = new Map<string, any>(); const streamed = new Set<string>();
  let threadId: string | null = null; let turnId: string | null = null;
  const pendingUsage: any[] = [];
  const reportUsage = (params: any) => {
    if (params.threadId !== threadId || params.turnId !== turnId) return;
    const usage = codexUsage(params.tokenUsage ?? {}); if (usage) options.onSignal({ type: 'usage', usage });
  };
  let done!: () => void; const finished = new Promise<void>(resolve => { done = resolve; });
  const rpc = createRpc(options.executable, codexServerArguments, options.session.caminho_execucao,
    (method, params) => {
      if (method === 'thread/tokenUsage/updated') {
        if (turnId) reportUsage(params); else if (pendingUsage.length < 100) pendingUsage.push(params);
      }
      if (method === 'item/started') items.set(params.item.id, params.item);
      if (method === 'item/agentMessage/delta') { streamed.add(params.itemId); options.onSignal({ type: 'text', text: params.delta }); }
      if (method === 'item/completed' && params.item.type === 'agentMessage') {
        if (!streamed.has(params.item.id)) options.onSignal({ type: 'text', text: params.item.text ?? '' });
        options.onSignal({ type: 'text', text: '\n\n' }); items.delete(params.item.id);
      }
      if (method === 'turn/completed') {
        completed = params.turn.status === 'completed';
        if (!completed) error = params.turn.error?.message ?? `Turno ${params.turn.status}.`;
        done();
      }
    },
    async (method, params) => {
      if (!['item/commandExecution/requestApproval', 'item/fileChange/requestApproval', 'item/permissions/requestApproval'].includes(method)) throw new Error('Interação não suportada pelo Octopus. Responda em uma nova mensagem.');
      const input = { ...params, item: items.get(params.itemId) };
      const allowed = options.session.modo_acesso === 'aprovacao' && await options.onApproval(method.includes('fileChange') ? 'Alterar arquivos' : method.includes('permissions') ? 'Permissões adicionais' : 'Executar comando', input);
      const denied = Array.isArray(params.availableDecisions) && !params.availableDecisions.includes('decline') && params.availableDecisions.includes('cancel') ? 'cancel' : 'decline';
      return method.includes('permissions') ? { permissions: allowed ? params.permissions : {}, scope: 'turn' } : { decision: allowed ? 'accept' : denied };
    });
  void (async () => {
    try {
      await rpc.initialize();
      const catalog = await readModels(rpc);
      const model = options.session.modelo || catalog.modelos.find(model => model.padrao)?.id;
      const config = { cwd: options.session.caminho_execucao, ...codexPolicy(options.session), model: model || null,
        config: { mcp_servers: {} } };
      const response = await rpc.call(options.session.sessao_externa_id ? 'thread/resume' : 'thread/start',
        options.session.sessao_externa_id ? { ...config, threadId: options.session.sessao_externa_id } : config);
      const id = response.thread.id;
      threadId = id;
      const expectedSandbox = options.session.modo_acesso === 'leitura' ? 'readOnly' : 'workspaceWrite';
      if (response.sandbox?.type !== expectedSandbox || response.approvalPolicy !== config.approvalPolicy || response.approvalsReviewer !== 'user') {
        throw new Error('A política efetiva informada pelo Codex difere da selecionada. A execução foi bloqueada antes do envio da tarefa.');
      }
      options.onSignal({ type: 'native', id });
      if (typeof response.model === 'string') options.onSignal({ type: 'model', model: response.model });
      const started = await rpc.call('turn/start', { threadId: id, input: [{ type: 'text', text: options.prompt, text_elements: [] }],
        model: model || null, effort: options.session.esforco === 'padrao' ? null : options.session.esforco,
        approvalPolicy: codexPolicy(options.session).approvalPolicy, approvalsReviewer: 'user' });
      turnId = started.turn.id;
      for (const notification of pendingUsage) reportUsage(notification); pendingUsage.length = 0;
      await Promise.race([finished, rpc.closed.then(() => { if (!completed && !cancelled) throw new Error('O Codex encerrou sem resultado estruturado.'); })]);
    } catch (cause) { if (!cancelled) error = redactDiagnostics(cause instanceof Error ? cause.message : String(cause)); }
    finally { await rpc.stop(); options.onExit({ code: error ? null : 0, cancelled, completed, error }); }
  })();
  return { cancel: async () => { cancelled = true; done(); await rpc.stop(); } };
}
