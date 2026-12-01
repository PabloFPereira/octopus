import { app, BrowserWindow, dialog, ipcMain, Notification, shell, session as electronSession } from 'electron';
import { fileURLToPath, pathToFileURL } from 'node:url';
import path from 'node:path';
import { mkdirSync } from 'node:fs';
import type { ZodType } from 'zod';
import { z } from 'zod';
import { isSessionBusy, schemas, type AgentId, type ModelCatalog, type AppEvent } from '../../../packages/contracts';
import { canonicalDirectory } from '../../../packages/security';
import { Store } from '../../../packages/persistence';
import { SessionManager } from '../../../packages/core';
import { detectAgents } from '../../../packages/agents';
import { gitStatus } from '../../../packages/git';
import { AxonService } from '../../../packages/axon';
import { claudeModels, runClaude } from '../../../packages/agents/claude';
import { codexModels, runCodex } from '../../../packages/agents/codex';
import { LocalServerManager } from '../../../packages/servers';
import { serverSchemas } from '../../../packages/contracts/servers';
import { WorkspaceManager } from '../../../packages/workspaces';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const runtimeFile = (name: string, source: string) => app.isPackaged ? path.join(process.resourcesPath, 'runtime', name) : path.join(root, '..', source);
const devUrl = process.env.OCTOPUS_DEV_URL;
if (devUrl && devUrl !== 'http://127.0.0.1:5173') throw new Error('URL de desenvolvimento inválida.');
if (process.env.OCTOPUS_DATA_DIR) app.setPath('userData', path.resolve(process.env.OCTOPUS_DATA_DIR));
app.setName('Octopus');
app.setAppUserModelId('com.octopus.desktop');
let window: BrowserWindow | null = null;
let store: Store;
let manager: SessionManager;
let axon: AxonService;
let localServers: LocalServerManager;
let workspaces: WorkspaceManager;
let closing = false; let shutdownStarted = false; let confirming = false;
const nativeNotifications = new Set<Notification>();
let pendingFocus: { sessao_id: string; notificacao_id?: string } | null = null;

const rendererFile = path.join(root, 'renderer', 'index.html');
function allowedUrl(url: string): boolean {
  return devUrl ? new URL(url).origin === devUrl : url === pathToFileURL(rendererFile).href;
}
function emit(event: AppEvent): void {
  if (event.tipo === 'foco') pendingFocus = { sessao_id: event.sessao_id, notificacao_id: event.notificacao_id };
  if (window && !window.isDestroyed()) window.webContents.send('app:evento', event);
  if (event.tipo !== 'notificacao') return;
  const prefs = store.layout();
  if (prefs.silenciadas.includes(event.notificacao.sessao_id)) return;
  if (Notification.isSupported()) {
    try {
      // OS notifications contain only the configured project/session names and result.
      const notification = new Notification({ title: 'Octopus · Workspace pessoal', body: `${event.notificacao.titulo}\n${new Date(event.notificacao.criacao_timestamp).toLocaleTimeString('pt-BR')}`, silent: !prefs.som });
      nativeNotifications.add(notification);
      notification.on('click', () => {
        if (!window || window.isDestroyed()) return;
        if (window.isMinimized()) window.restore();
        window.show(); window.focus();
        emit({ tipo: 'foco', sessao_id: event.notificacao.sessao_id, notificacao_id: event.notificacao.notificacao_id });
      });
      notification.on('close', () => nativeNotifications.delete(notification));
      notification.on('failed', () => nativeNotifications.delete(notification));
      notification.show();
    } catch { /* Internal persisted notification is available regardless of OS delivery. */ }
  }
}

function register<T>(channel: string, schema: ZodType<T> | null, fn: (value: T) => unknown): void {
  ipcMain.handle(channel, (event, payload) => {
    if (!window || event.sender !== window.webContents || event.senderFrame !== window.webContents.mainFrame || !allowedUrl(event.senderFrame.url)) {
      throw new Error('Origem IPC não autorizada.');
    }
    const result = schema?.safeParse(payload);
    if (result && !result.success) throw new Error(result.error.issues.map(issue => `${issue.path.join('.')}: ${issue.message}`).join('; '));
    const parsed = result?.success ? result.data : undefined as T;
    return fn(parsed);
  });
}

async function main(): Promise<void> {
  await app.whenReady();
  mkdirSync(app.getPath('userData'), { recursive: true });
  store = new Store(path.join(app.getPath('userData'), 'octopus.sqlite'), path.join(root, '..', 'migrations', '001_initial.sql'));
  store.reconcile();
  const agents = await detectAgents();
  axon = new AxonService(runtimeFile('axon-bridge.py', 'packages/axon/bridge.py'));
  localServers = new LocalServerManager(store, servidor_id => emit({ tipo: 'servidores', servidor_id }));
  workspaces = new WorkspaceManager(store, app.getPath('userData'), emit);
  await workspaces.reconcile();
  manager = new SessionManager(store, agents, emit, { executable: process.execPath, script: runtimeFile('simulator.mjs', 'packages/agents/simulator.mjs') }, 6, axon, { claude: runClaude, codex: runCodex }, (session, input) => localServers.startForSession(session, input), workspaces);
  electronSession.defaultSession.setPermissionRequestHandler((_webContents, _permission, callback) => callback(false));
  electronSession.defaultSession.setPermissionCheckHandler(() => false);
  electronSession.defaultSession.webRequest.onHeadersReceived((details, callback) => {
    callback({ responseHeaders: { ...details.responseHeaders, 'Content-Security-Policy': [
      `default-src 'self'; script-src 'self'${devUrl ? " 'unsafe-inline'" : ''}; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'self'${devUrl ? ' ws://127.0.0.1:5173' : ''}; object-src 'none'; base-uri 'none'; frame-src 'none'; form-action 'none'`,
    ] } });
  });
  register('app:carregar', null, () => ({ projetos: store.projects(), sessoes: store.sessions(), notificacoes: store.notices(), agentes: agents, layout: store.layout(), aprovacoes: store.approvals(), foco_pendente: pendingFocus }));
  register('app:abrir-link', z.string().url().max(4096), async url => {
    const parsed = new URL(url);
    if (!['https:', 'http:'].includes(parsed.protocol) || parsed.username || parsed.password) throw new Error('Link não permitido.');
    await shell.openExternal(parsed.href);
  });
  const catalogs = new Map<AgentId, { at: number; promise: Promise<ModelCatalog> }>();
  const models = (id: AgentId): Promise<ModelCatalog> => {
    const cached = catalogs.get(id); if (cached && Date.now() - cached.at < 5 * 60 * 1000) return cached.promise;
    const agent = agents.find(agent => agent.agente_id === id);
    if (!agent?.disponivel || id === 'simulado') return Promise.resolve({ modelos: [], aviso: id === 'simulado' ? null : 'Agente indisponível.' });
    const promise = id === 'claude' ? claudeModels(agent.executavel!, app.getPath('userData')) : codexModels(agent.executavel!, app.getPath('userData'));
    catalogs.set(id, { at: Date.now(), promise }); return promise;
  };
  const validateSettings = async (agentId: AgentId, settings: import('../../../packages/contracts').AgentSettings) => {
    if (agentId === 'simulado' || settings.esforco === 'padrao') return;
    const catalog = await models(agentId);
    const model = catalog.modelos.find(model => model.id === settings.modelo);
    if (model && !model.esforcos.includes(settings.esforco)) throw new Error('Este modelo não oferece o esforço selecionado. Escolha Padrão ou um nível compatível.');
  };
  register('agente:modelos', schemas.agenteId, value => models(value.agente_id));
  register('agente:configurar', schemas.agenteConfigurar, async value => {
    await validateSettings(store.session(value.sessao_id).agente_id, value);
    return manager.configure(value.sessao_id, value);
  });
  register('agente:aprovar', schemas.aprovar, value => manager.resolveApproval(value.sessao_id, value.aprovacao_id, value.aprovar));
  register('projeto:selecionar', null, async () => {
    const result = await dialog.showOpenDialog(window!, { title: 'Selecionar projeto', properties: ['openDirectory'] });
    return result.canceled ? null : result.filePaths[0] ?? null;
  });
  register('projeto:criar', schemas.projetoCriar, async value => store.createProject(value.nome, await canonicalDirectory(value.caminho_diretorio)));
  register('projeto:arquivar', schemas.projetoArquivar, value => store.archiveProject(value.projeto_id));
  register('sessao:criar', schemas.sessaoCriar, async value => {
    const settings = { modelo: value.modelo ?? '', esforco: value.esforco ?? 'padrao', modo_acesso: value.modo_acesso ?? 'direto' };
    await validateSettings(value.agente_id, settings);
    return manager.createSession(value.projeto_id, value.agente_id, value.nome, settings);
  });
  register('sessao:mensagens', schemas.sessaoId, value => { store.session(value.sessao_id); return store.messages(value.sessao_id); });
  register('sessao:atividades', schemas.sessaoId, value => store.activities(value.sessao_id));
  register('sessao:renomear', schemas.sessaoRenomear, value => {
    const session = store.renameSession(value.sessao_id, value.nome);
    emit({ tipo: 'estado', sessao: session }); return session;
  });
  register('sessao:enviar', schemas.enviar, value => { if (shutdownStarted) throw new Error('O Octopus está encerrando.'); return manager.send(value.sessao_id, value.mensagem, value.contexto_id); });
  register('axon:status', schemas.sessaoId, value => axon.status(store.session(value.sessao_id).caminho_execucao));
  register('axon:configurar', schemas.axonConfigurar, value => {
    const session = store.session(value.sessao_id);
    if (isSessionBusy(session.estado) || session.estado === 'encerrada') throw new Error('Configure o Axon em uma sessão aberta e sem execução ativa.');
    const updated = store.setAxon(value.sessao_id, value.ativo, value.incluir_decisoes, value.automatico);
    axon.invalidate(value.sessao_id); emit({ tipo: 'estado', sessao: updated }); return updated;
  });
  register('axon:preparar', schemas.axonPreparar, async value => {
    const session = await workspaces.prepare(value.sessao_id);
    if (isSessionBusy(session.estado) || session.estado === 'encerrada') throw new Error('Aguarde a execução terminar para preparar contexto.');
    return axon.prepare(session, value.mensagem);
  });
  register('axon:indexar', schemas.sessaoId, async value => {
    const session = await workspaces.prepare(value.sessao_id);
    if (store.sessions().some(s => s.caminho_execucao === session.caminho_execucao && isSessionBusy(s.estado))) throw new Error('Aguarde as execuções desta pasta antes de atualizar o índice.');
    return axon.index(session.caminho_execucao);
  });
  register('sessao:cancelar', schemas.sessaoId, value => manager.cancel(value.sessao_id));
  register('sessao:encerrar', schemas.sessaoId, value => manager.closeSession(value.sessao_id));
  register('sessao:git', schemas.sessaoId, async value => {
    const session = store.session(value.sessao_id);
    return gitStatus(await canonicalDirectory(session.caminho_execucao),session.ambiente?.branch_destino ?? undefined);
  });
  register('ambiente:consultar', schemas.sessaoId, value => workspaces.report(value.sessao_id));
  register('ambiente:preparar', schemas.sessaoId, value => workspaces.prepare(value.sessao_id));
  register('integracao:configurar', schemas.integracaoConfigurar, value => workspaces.configure(value.sessao_id,value.comandos));
  register('integracao:enfileirar', schemas.sessaoId, value => workspaces.enqueue(value.sessao_id));
  register('integracao:aprovar', schemas.integracaoId, value => workspaces.approve(value.integracao_id));
  register('integracao:repetir', schemas.integracaoId, value => workspaces.retry(value.integracao_id));
  register('integracao:cancelar', schemas.integracaoId, value => workspaces.cancel(value.integracao_id));
  register('integracao:conflito', schemas.integracaoConflito, value => workspaces.conflict(value.integracao_id,value.caminho));
  register('integracao:resolver', schemas.integracaoResolver, value => workspaces.resolve(value.integracao_id,value.caminho,value.escolha,value.conteudo));
  register('integracao:validar-resolucao', schemas.integracaoId, value => workspaces.validateResolution(value.integracao_id));
  register('notificacao:ler', schemas.notificacaoLer, value => store.readNotice(value.notificacao_id));
  register('notificacao:abrir', schemas.notificacaoAbrir, value => { const result = store.openNotifiedSession(value.sessao_id, value.notificacao_id); pendingFocus = null; return result; });
  register('uso:consultar', schemas.usoConsultar, value => store.usage(value));
  register('uso:orcamento', schemas.usoOrcamento, value => store.saveBudget(value));
  register('layout:salvar', schemas.layout, value => store.saveLayout(value));
  register('servidor:listar', null, () => localServers.report());
  register('servidor:salvar', serverSchemas.salvar, value => localServers.save(value));
  register('servidor:iniciar', serverSchemas.id, value => localServers.start(value.servidor_id));
  register('servidor:parar', serverSchemas.id, value => localServers.stop(value.servidor_id));
  register('servidor:encerrar-processo', serverSchemas.encerrar, value => localServers.terminateListener(value));
  register('servidor:reiniciar', serverSchemas.id, value => localServers.restart(value.servidor_id));
  register('servidor:remover', serverSchemas.id, value => localServers.remove(value.servidor_id));
  register('servidor:logs', serverSchemas.id, value => localServers.readLogs(value.servidor_id));
  register('servidor:comandos', serverSchemas.pasta, value => localServers.suggestions(value.projeto_id, value.caminho_execucao));
  register('servidor:abrir', serverSchemas.abrir, value => shell.openExternal(value.url));
  window = new BrowserWindow({ title: 'Octopus', icon: app.isPackaged ? path.join(process.resourcesPath, 'octopus.ico') : path.join(root, '..', 'assets', process.platform === 'win32' ? 'octopus.ico' : 'octopus.png'), width: 1440, height: 940, minWidth: 950, minHeight: 680, backgroundColor: '#101214',
    autoHideMenuBar: true, show: false, webPreferences: { preload: path.join(root, 'preload', 'index.cjs'), contextIsolation: true, nodeIntegration: false, sandbox: true, webSecurity: true } });
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  window.webContents.on('will-navigate', (event, url) => { if (!allowedUrl(url)) event.preventDefault(); });
  window.webContents.on('will-attach-webview', event => event.preventDefault());
  window.once('ready-to-show', () => window?.show());
  window.on('close', event => {
    if (closing) return;
    event.preventDefault();
    if (confirming) return;
    confirming = true;
    void (async () => {
      if (manager.activeCount + axon.maintenanceCount + localServers.activeCount + workspaces.activeCount > 0) {
        const decision = await dialog.showMessageBox(window!, { type: 'question', title: 'Execuções em andamento',
          message: `${manager.activeCount + axon.maintenanceCount + localServers.activeCount + workspaces.activeCount} atividade(s) em execução.`, detail: 'Sair interrompe agentes, validações de integração, indexações Axon e servidores iniciados pelo Octopus. Você também pode manter o aplicativo aberto e minimizar a janela.',
          buttons: ['Manter aberto', 'Interromper e sair'], defaultId: 0, cancelId: 0, noLink: true });
        if (decision.response !== 1) { confirming = false; return; }
      }
      await shutdown();
    })();
  });
  if (devUrl) await window.loadURL(devUrl); else await window.loadFile(rendererFile);
}
async function shutdown(): Promise<void> {
  if (shutdownStarted) return;
  shutdownStarted = true;
  const results = await Promise.allSettled([manager.shutdown(), localServers.shutdown(), workspaces.shutdown()]);
  const failure = results.find((result): result is PromiseRejectedResult => result.status === 'rejected');
  if (failure) {
    shutdownStarted = false; confirming = false;
    await dialog.showMessageBox(window!, { type: 'error', title: 'Atividade ainda em execução', message: failure.reason instanceof Error ? failure.reason.message : String(failure.reason), buttons: ['Manter Octopus aberto'] });
    return;
  }
  axon.dispose();
  store.close(); closing = true; app.quit();
}
app.on('before-quit', event => {
  if (closing || !manager) return;
  event.preventDefault();
  window?.close();
});
app.on('window-all-closed', () => { if (closing) app.quit(); });
if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', () => { if (window?.isMinimized()) window.restore(); window?.focus(); });
  main().catch(error => { dialog.showErrorBox('Não foi possível iniciar o Octopus', error instanceof Error ? error.message : String(error)); app.exit(1); });
}
