import type { ModelCatalog, Session } from '../contracts';
import type { AgentRunOptions } from './runtime';
import type { ProcessHandle } from '../processes';
import { StdioRpc } from './rpc';
import { redactDiagnostics } from '../security';
import { codexUsage } from './usage';
import { developmentInstructions } from './development';
import type { AgentActivity } from '../contracts';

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
  const items = new Map<string, any>();
  const answers = new Map<string, { text: string; phase?: string }>();
  const activity = (item: any, finished: boolean) => {
    const estado = !finished ? 'executando' : item.status === 'failed' || item.status === 'declined' || item.success === false || (typeof item.exitCode === 'number' && item.exitCode !== 0) ? 'falhou' : 'concluida';
    let value: AgentActivity | null = null;
    if (item.type === 'commandExecution') value = { id: item.id, tipo: 'comando', titulo: 'Comando CLI', detalhe: item.command, saida: item.aggregatedOutput, codigo_saida: item.exitCode, estado };
    if (item.type === 'fileChange') value = { id: item.id, tipo: 'arquivo', titulo: 'Alterar arquivos', detalhe: (item.changes ?? []).map((change: any) => change.path).join('\n'), estado };
    if (item.type === 'dynamicToolCall' || item.type === 'mcpToolCall') value = { id: item.id, tipo: String(item.tool).includes('axon') || item.server === 'axon' ? 'axon' : item.tool === 'octopus_start_server' ? 'comando' : 'agente', titulo: item.tool === 'axon_search' ? 'Buscar contexto Axon' : item.tool === 'octopus_start_server' ? 'Servidor local · CLI' : String(item.tool), detalhe: item.arguments?.query ?? item.arguments?.command, estado };
    if (item.type === 'webSearch') value = { id: item.id, tipo: 'busca', titulo: 'Consulta web', detalhe: item.query, estado };
    if (value) options.onSignal({ type: 'activity', activity: value });
  };
  let threadId: string | null = null; let turnId: string | null = null;
  const pendingUsage: any[] = [];
  const reportUsage = (params: any) => {
    if (params.threadId !== threadId || params.turnId !== turnId) return;
    const usage = codexUsage(params.tokenUsage ?? {}); if (usage) options.onSignal({ type: 'usage', usage });
  };
  let done!: () => void; const finished = new Promise<void>(resolve => { done = resolve; });
  const rpc = createRpc(options.executable, codexServerArguments, options.session.caminho_execucao,
    (method, params) => {
      if (params.threadId && threadId && params.threadId !== threadId) return;
      if (params.turnId && turnId && params.turnId !== turnId) return;
      if (method === 'thread/tokenUsage/updated') {
        if (turnId) reportUsage(params); else if (pendingUsage.length < 100) pendingUsage.push(params);
      }
      if (method === 'item/started') {
        items.set(params.item.id, params.item); activity(params.item, false);
        if (params.item.type === 'agentMessage') answers.set(params.item.id, { text: params.item.text ?? '', phase: params.item.phase });
      }
      if (method === 'item/agentMessage/delta') { const current = answers.get(params.itemId) ?? { text: '', phase: undefined }; current.text = (current.text + params.delta).slice(-2 * 1024 * 1024); answers.set(params.itemId, current); }
      if (method === 'item/completed') {
        if (params.item.type === 'agentMessage') answers.set(params.item.id, { text: params.item.text ?? answers.get(params.item.id)?.text ?? '', phase: params.item.phase ?? answers.get(params.item.id)?.phase });
        else activity(params.item, true);
        items.delete(params.item.id);
      }
      if (method === 'turn/completed') {
        completed = params.turn.status === 'completed';
        if (!completed) error = params.turn.error?.message ?? `Turno ${params.turn.status}.`;
        const messages = [...answers.values()];
        const finals = messages.filter(message => message.phase === 'final_answer');
        const final = finals.length ? finals.map(message => message.text).join('\n\n') : completed ? messages.filter(message => !message.phase || message.phase === 'partial_answer').at(-1)?.text : '';
        if (final?.trim()) options.onSignal({ type: 'text', text: final.slice(0, 2 * 1024 * 1024) });
        done();
      }
    },
    async (method, params) => {
      if (method === 'item/tool/call' && params.tool === 'octopus_start_server') {
        if (params.threadId !== threadId || (turnId && params.turnId !== turnId) || !options.startServer) throw new Error('Servidor local indisponível nesta execução.');
        const input = params.arguments;
        if (options.session.modo_acesso === 'aprovacao' && !await options.onApproval('Iniciar servidor local', input)) return { success: false, contentItems: [{ type: 'inputText', text: 'Operação recusada pelo usuário.' }] };
        try { return { success: true, contentItems: [{ type: 'inputText', text: await options.startServer(input) }] }; }
        catch (cause) { return { success: false, contentItems: [{ type: 'inputText', text: redactDiagnostics(cause instanceof Error ? cause.message : String(cause)) }] }; }
      }
      if (method === 'item/tool/call' && params.tool === 'axon_search') {
        if (params.threadId !== threadId || (turnId && params.turnId !== turnId)) throw new Error('Consulta de outra execução recusada.');
        const query = params.arguments?.query;
        if (!options.searchContext || typeof query !== 'string' || !query.trim() || query.length > 4000) return { success: false, contentItems: [{ type: 'inputText', text: 'Axon indisponível ou consulta inválida. Continue com as ferramentas nativas do projeto.' }] };
        try { return { success: true, contentItems: [{ type: 'inputText', text: await options.searchContext(query) }] }; }
        catch (cause) { return { success: false, contentItems: [{ type: 'inputText', text: redactDiagnostics(cause instanceof Error ? cause.message : String(cause)) }] }; }
      }
      if (!['item/commandExecution/requestApproval', 'item/fileChange/requestApproval', 'item/permissions/requestApproval'].includes(method)) throw new Error('Interação não suportada pelo Octopus. Responda em uma nova mensagem.');
      const input = { ...params, item: items.get(params.itemId) };
      const allowed = options.session.modo_acesso === 'aprovacao' && await options.onApproval(method.includes('fileChange') ? 'Alterar arquivos' : method.includes('permissions') ? 'Permissões adicionais' : 'Executar comando', input);
      const denied = Array.isArray(params.availableDecisions) && !params.availableDecisions.includes('decline') && params.availableDecisions.includes('cancel') ? 'cancel' : 'decline';
      return method.includes('permissions') ? { permissions: allowed ? params.permissions : {}, scope: 'turn' } : { decision: allowed ? 'accept' : denied };
    });
  void (async () => {
    try {
      await rpc.initialize(true);
      const model = options.session.modelo || null;
      const config = { cwd: options.session.caminho_execucao, ...codexPolicy(options.session), model: model || null,
        developerInstructions: developmentInstructions(options.session.caminho_execucao) + `\nAxon nesta sessão: ${options.searchContext ? 'ativado; pode usar axon_search' : 'desativado; não use axon_search'}. Gerenciador de servidores: ${options.startServer ? 'disponível' : 'indisponível nesta política; não use octopus_start_server'}.`,
        config: { mcp_servers: {}, 'sandbox_workspace_write.network_access': options.session.modo_acesso === 'direto' } };
      const response = await rpc.call(options.session.sessao_externa_id ? 'thread/resume' : 'thread/start',
        options.session.sessao_externa_id ? { ...config, threadId: options.session.sessao_externa_id, excludeTurns: true } : { ...config, dynamicTools: [
          { name: 'axon_search', description: 'Consulta somente leitura ao índice Axon deste projeto, quando habilitado nesta sessão. Localize funções e arquivos antes de ler o código completo.', inputSchema: { type: 'object', properties: { query: { type: 'string' } }, required: ['query'], additionalProperties: false } },
          { name: 'octopus_start_server', description: 'Inicia comando CLI como servidor localhost persistente gerenciado pelo Octopus, quando a política da sessão permite. restart só reinicia processos próprios.', inputSchema: { type: 'object', properties: { name: { type: 'string' }, command: { type: 'string' }, url: { type: 'string' }, directory: { type: 'string' }, restart: { type: 'boolean' } }, required: ['name', 'command', 'url'], additionalProperties: false } },
        ] });
      const id = response.thread.id;
      threadId = id;
      const expectedSandbox = options.session.modo_acesso === 'leitura' ? 'readOnly' : 'workspaceWrite';
      if (response.sandbox?.type !== expectedSandbox || response.approvalPolicy !== config.approvalPolicy || response.approvalsReviewer !== 'user') {
        throw new Error('A política efetiva informada pelo Codex difere da selecionada. A execução foi bloqueada antes do envio da tarefa.');
      }
      options.onSignal({ type: 'native', id });
      if (typeof response.model === 'string') options.onSignal({ type: 'model', model: response.model });
      const started = await rpc.call('turn/start', { threadId: id, input: [{ type: 'text', text: options.prompt, text_elements: [] }],
        sandboxPolicy: options.session.modo_acesso === 'leitura' ? { type: 'readOnly' } : { type: 'workspaceWrite', writableRoots: [options.session.caminho_execucao], networkAccess: options.session.modo_acesso === 'direto' },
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
