import { DatabaseSync } from 'node:sqlite';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { pathKey } from '../security';
import { budgetMonthStart, cleanUsage, emptyUsage, subtractUsage } from '../core/usage';
import type { RecordedUsage, TokenUsage, UsageBudget, UsageFilter, UsageRecord, UsageReport, UsageSignal } from '../contracts';
import type { AgentId, AgentSettings, Approval, ExecutionState, Layout, Message, Notice, NoticeType, Project, Session, SessionState } from '../contracts';
import type { LocalServer, LocalServerInput, AgentActivity, ExecutionActivity } from '../contracts';
import type { SessionWorkspace, IntegrationJob } from '../contracts/workspaces';

const defaultLayout: Layout = { abertas: [], ativa: null, dividido: false, tema: 'escuro', som: false, silenciadas: [] };
const sessionColumns = 'sessao_id, projeto_id, agente_id, nome, caminho_execucao, estado, sessao_externa_id, criacao_timestamp, atualizacao_timestamp, axon_ativo, axon_decisoes, axon_automatico, modelo, esforco, modo_acesso, modelo_efetivo';
const messageColumns = 'mensagem_id, sessao_id, execucao_id, papel, conteudo, sequencia, criacao_timestamp';
const noticeColumns = 'notificacao_id, sessao_id, execucao_id, tipo, titulo, lida, criacao_timestamp';
const now = () => new Date().toISOString();

export class Store {
  readonly db: DatabaseSync;
  constructor(file: string, migrationPath: string) {
    this.db = new DatabaseSync(file);
    this.db.exec('PRAGMA foreign_keys = ON; PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000;');
    const version = Number(this.db.prepare('PRAGMA user_version').get()?.user_version ?? 0);
    if (version > 7) throw new Error('Banco de uma versão mais recente do Octopus.');
    if (version === 0) this.transaction(() => {
      this.db.exec(readFileSync(migrationPath, 'utf8'));
      this.db.prepare('INSERT INTO tb_app_workspace (workspace_id, nome, criacao_timestamp) VALUES (?, ?, ?)')
        .run('pessoal', 'Workspace pessoal', now());
      this.db.exec('PRAGMA user_version = 1');
    });
    if (version < 2) this.transaction(() => {
      this.db.exec(readFileSync(path.join(path.dirname(migrationPath), '002_axon.sql'), 'utf8'));
      this.db.exec('PRAGMA user_version = 2');
    });
    if (version < 3) this.transaction(() => {
      this.db.exec(readFileSync(path.join(path.dirname(migrationPath), '003_agent_settings.sql'), 'utf8'));
      this.db.exec('PRAGMA user_version = 3');
    });
    if (version < 4) this.transaction(() => {
      this.db.exec(readFileSync(path.join(path.dirname(migrationPath), '004_usage.sql'), 'utf8'));
      this.db.exec('PRAGMA user_version = 4');
    });
    if (version < 5) this.transaction(() => {
      this.db.exec(readFileSync(path.join(path.dirname(migrationPath), '005_local_servers.sql'), 'utf8'));
      this.db.exec('PRAGMA user_version = 5');
    });
    if (version < 6) this.transaction(() => {
      this.db.exec(readFileSync(path.join(path.dirname(migrationPath), '006_execution_activity.sql'), 'utf8'));
      this.db.exec('PRAGMA user_version = 6');
    });
    if (version < 7) this.transaction(() => {
      this.db.exec(readFileSync(path.join(path.dirname(migrationPath), '007_workspaces.sql'), 'utf8'));
      this.db.exec('PRAGMA user_version = 7');
    });
  }
  transaction<T>(fn: () => T): T {
    this.db.exec('BEGIN IMMEDIATE');
    try { const result = fn(); this.db.exec('COMMIT'); return result; }
    catch (error) { this.db.exec('ROLLBACK'); throw error; }
  }
  projects(): Project[] {
    return this.db.prepare('SELECT projeto_id, nome, caminho_diretorio, arquivado FROM tb_app_projeto WHERE arquivado = 0 ORDER BY criacao_timestamp').all()
      .map(row => ({ ...row, arquivado: Boolean(row.arquivado) })) as unknown as Project[];
  }
  serverProject(id: string): Project {
    const row = this.db.prepare('SELECT projeto_id,nome,caminho_diretorio,arquivado FROM tb_app_projeto WHERE projeto_id=?').get(id);
    if (!row) throw new Error('Projeto não encontrado.');
    return { ...row, arquivado: Boolean(row.arquivado) } as unknown as Project;
  }
  localServers(): LocalServer[] {
    return this.db.prepare('SELECT s.*,p.nome AS projeto FROM tb_app_servidor_local s JOIN tb_app_projeto p ON p.projeto_id=s.projeto_id ORDER BY s.criacao_timestamp,s.servidor_id').all() as unknown as LocalServer[];
  }
  localServer(id: string): LocalServer {
    const row = this.localServers().find(server => server.servidor_id === id);
    if (!row) throw new Error('Servidor não encontrado.');
    return row;
  }
  saveLocalServer(value: LocalServerInput, id?: string): LocalServer {
    const timestamp = now();
    if (id) {
      this.localServer(id);
      this.db.prepare('UPDATE tb_app_servidor_local SET nome=?,projeto_id=?,caminho_execucao=?,comando=?,url=?,atualizacao_timestamp=? WHERE servidor_id=?').run(value.nome, value.projeto_id, value.caminho_execucao, value.comando, value.url, timestamp, id);
    } else {
      if (this.localServers().length >= 100) throw new Error('Limite de 100 servidores cadastrados atingido.');
      id = randomUUID();
      this.db.prepare('INSERT INTO tb_app_servidor_local (servidor_id,nome,projeto_id,caminho_execucao,comando,url,criacao_timestamp,atualizacao_timestamp) VALUES (?,?,?,?,?,?,?,?)').run(id, value.nome, value.projeto_id, value.caminho_execucao, value.comando, value.url, timestamp, timestamp);
    }
    return this.localServer(id);
  }
  deleteLocalServer(id: string): void {
    this.localServer(id); this.db.prepare('DELETE FROM tb_app_servidor_local WHERE servidor_id=?').run(id);
  }
  createProject(nome: string, directory: string): Project {
    const projeto_id = randomUUID();
    const existing = this.db.prepare('SELECT caminho_diretorio FROM tb_app_projeto').all().some(row => pathKey(String(row.caminho_diretorio)) === pathKey(directory));
    if (existing) throw new Error('Este diretório já foi cadastrado.');
    this.db.prepare('INSERT INTO tb_app_projeto (projeto_id, workspace_id, nome, caminho_diretorio, criacao_timestamp) VALUES (?, ?, ?, ?, ?)')
      .run(projeto_id, 'pessoal', nome, directory, now());
    return { projeto_id, nome, caminho_diretorio: directory, arquivado: false };
  }
  archiveProject(id: string): void {
    if (this.sessions().some(s => s.projeto_id === id && s.estado !== 'encerrada')) throw new Error('Encerre as sessões do projeto antes de arquivá-lo.');
    this.db.prepare('UPDATE tb_app_projeto SET arquivado = 1 WHERE projeto_id = ?').run(id);
  }
  private hydrateSession(row: unknown): Session {
    const session = row as Session;
    session.ambiente = this.workspace(session.sessao_id) ?? undefined;
    if (session.estado === 'executando' && this.db.prepare("SELECT 1 FROM tb_app_aprovacao WHERE sessao_id=? AND estado='pendente' LIMIT 1").get(session.sessao_id)) return { ...session, estado: 'aguardando_aprovacao' };
    return session;
  }
  workspace(id: string): SessionWorkspace | null {
    const row = this.db.prepare('SELECT valor_json FROM tb_app_ambiente WHERE sessao_id=?').get(id);
    return row ? JSON.parse(String(row.valor_json)) : null;
  }
  saveWorkspace(value: SessionWorkspace): Session {
    this.transaction(() => {
      const previous = this.session(value.sessao_id);
      this.db.prepare('INSERT INTO tb_app_ambiente(sessao_id,valor_json) VALUES(?,?) ON CONFLICT(sessao_id) DO UPDATE SET valor_json=excluded.valor_json').run(value.sessao_id, JSON.stringify(value));
      this.db.prepare('UPDATE tb_app_sessao SET caminho_execucao=?,sessao_externa_id=?,atualizacao_timestamp=? WHERE sessao_id=?').run(path.join(value.caminho_worktree, value.subdiretorio), previous.caminho_execucao === path.join(value.caminho_worktree, value.subdiretorio) ? previous.sessao_externa_id : null, now(), value.sessao_id);
    });
    return this.session(value.sessao_id);
  }
  acknowledgeWorkspaceHistory(id: string): void {
    const workspace = this.workspace(id);
    if (workspace?.retomar_historico) { workspace.retomar_historico = false; this.db.prepare('UPDATE tb_app_ambiente SET valor_json=? WHERE sessao_id=?').run(JSON.stringify(workspace),id); }
  }
  integrations(): IntegrationJob[] {
    return this.db.prepare('SELECT valor_json FROM tb_app_integracao ORDER BY criado_em,rowid').all().map(row => JSON.parse(String(row.valor_json)));
  }
  integration(id: string): IntegrationJob {
    const row = this.db.prepare('SELECT valor_json FROM tb_app_integracao WHERE integracao_id=?').get(id);
    if (!row) throw new Error('Integração não encontrada.');
    return JSON.parse(String(row.valor_json));
  }
  saveIntegration(value: IntegrationJob): void {
    value.atualizado_em = now();
    this.db.prepare('INSERT INTO tb_app_integracao(integracao_id,sessao_id,repo_chave,estado,valor_json,criado_em) VALUES(?,?,?,?,?,?) ON CONFLICT(integracao_id) DO UPDATE SET estado=excluded.estado,valor_json=excluded.valor_json').run(value.integracao_id,value.sessao_id,value.repo_chave,value.estado,JSON.stringify(value),value.criado_em);
  }
  integrationCommands(project: string): string[] | null {
    const row = this.db.prepare('SELECT comandos_json FROM tb_app_integracao_config WHERE projeto_id=?').get(project);
    return row ? JSON.parse(String(row.comandos_json)) : null;
  }
  saveIntegrationCommands(project: string, commands: string[]): void {
    this.db.prepare('INSERT INTO tb_app_integracao_config(projeto_id,comandos_json) VALUES(?,?) ON CONFLICT(projeto_id) DO UPDATE SET comandos_json=excluded.comandos_json').run(project,JSON.stringify(commands));
  }
  sessions(): Session[] { return this.db.prepare(`SELECT ${sessionColumns} FROM tb_app_sessao ORDER BY criacao_timestamp`).all().map(row => this.hydrateSession(row)); }
  session(id: string): Session {
    const row = this.db.prepare(`SELECT ${sessionColumns} FROM tb_app_sessao WHERE sessao_id = ?`).get(id);
    if (!row) throw new Error('Sessão não encontrada.');
    return this.hydrateSession(row);
  }
  createSession(project: Project, agent: AgentId, name: string): Session {
    const id = randomUUID(); const timestamp = now();
    this.db.prepare('INSERT INTO tb_app_sessao (sessao_id, projeto_id, agente_id, nome, caminho_execucao, estado, criacao_timestamp, atualizacao_timestamp) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .run(id, project.projeto_id, agent, name, project.caminho_diretorio, 'ociosa', timestamp, timestamp);
    return this.session(id);
  }
  renameSession(id: string, name: string): Session {
    this.db.prepare('UPDATE tb_app_sessao SET nome = ?, atualizacao_timestamp = ? WHERE sessao_id = ?').run(name, now(), id);
    return this.session(id);
  }
  setState(id: string, state: SessionState): Session {
    this.db.prepare('UPDATE tb_app_sessao SET estado = ?, atualizacao_timestamp = ? WHERE sessao_id = ?').run(state === 'aguardando_aprovacao' ? 'executando' : state, now(), id);
    return this.session(id);
  }
  setExternalId(id: string, external: string): void {
    this.db.prepare('UPDATE tb_app_sessao SET sessao_externa_id = ? WHERE sessao_id = ?').run(external, id);
  }
  configureAgent(id: string, settings: AgentSettings): Session {
    this.db.prepare('UPDATE tb_app_sessao SET modelo=?,esforco=?,modo_acesso=?,atualizacao_timestamp=? WHERE sessao_id=?')
      .run(settings.modelo, settings.esforco, settings.modo_acesso, now(), id);
    return this.session(id);
  }
  setModel(session: string, execution: string, model: string): void {
    this.db.prepare('UPDATE tb_app_sessao SET modelo_efetivo=? WHERE sessao_id=?').run(model, session);
    this.db.prepare('UPDATE tb_app_execucao SET modelo=? WHERE execucao_id=?').run(model, execution);
  }
  approvals(): Approval[] {
    return this.db.prepare('SELECT aprovacao_id,sessao_id,execucao_id,ferramenta,entrada,estado,criacao_timestamp FROM tb_app_aprovacao ORDER BY criacao_timestamp DESC LIMIT 200').all() as unknown as Approval[];
  }
  addApproval(session: string, execution: string, tool: string, input: string): Approval {
    const value: Approval = { aprovacao_id: randomUUID(), sessao_id: session, execucao_id: execution, ferramenta: tool, entrada: input, estado: 'pendente', criacao_timestamp: now() };
    this.db.prepare('INSERT INTO tb_app_aprovacao (aprovacao_id,sessao_id,execucao_id,ferramenta,entrada,estado,criacao_timestamp) VALUES (?,?,?,?,?,?,?)')
      .run(value.aprovacao_id, session, execution, tool, input, 'pendente', value.criacao_timestamp);
    return value;
  }
  decideApproval(id: string, state: Approval['estado']): Approval {
    this.db.prepare('UPDATE tb_app_aprovacao SET estado=?,decisao_timestamp=? WHERE aprovacao_id=?').run(state, now(), id);
    return this.db.prepare('SELECT aprovacao_id,sessao_id,execucao_id,ferramenta,entrada,estado,criacao_timestamp FROM tb_app_aprovacao WHERE aprovacao_id=?').get(id) as unknown as Approval;
  }
  setAxon(id: string, enabled: boolean, decisions: boolean, automatic = this.session(id).axon_automatico !== 0): Session {
    this.db.prepare('UPDATE tb_app_sessao SET axon_ativo = ?, axon_decisoes = ?, axon_automatico = ?, atualizacao_timestamp = ? WHERE sessao_id = ?')
      .run(Number(enabled), Number(decisions), Number(automatic), now(), id);
    return this.session(id);
  }
  activities(id: string): ExecutionActivity[] {
    this.session(id);
    return this.db.prepare('SELECT valor_json FROM (SELECT valor_json,inicio_timestamp,rowid AS ordem FROM tb_app_atividade WHERE sessao_id=? ORDER BY rowid DESC LIMIT 1000) ORDER BY ordem').all(id).map(row => JSON.parse(String(row.valor_json)));
  }
  recordActivity(session: string, execution: string, input: AgentActivity): ExecutionActivity {
    const previous = this.db.prepare('SELECT valor_json FROM tb_app_atividade WHERE execucao_id=? AND atividade_id=?').get(execution, input.id);
    const value: ExecutionActivity = { ...input, sessao_id: session, execucao_id: execution, inicio_timestamp: previous ? JSON.parse(String(previous.valor_json)).inicio_timestamp : now(), fim_timestamp: input.estado === 'executando' ? null : now() };
    this.db.prepare('INSERT INTO tb_app_atividade (atividade_id,execucao_id,sessao_id,valor_json,inicio_timestamp) VALUES (?,?,?,?,?) ON CONFLICT(execucao_id,atividade_id) DO UPDATE SET valor_json=excluded.valor_json').run(input.id, execution, session, JSON.stringify(value), value.inicio_timestamp);
    return value;
  }
  messages(id: string): Message[] {
    return (this.db.prepare(`SELECT ${messageColumns} FROM tb_app_mensagem WHERE sessao_id = ? ORDER BY sequencia`).all(id) as unknown as Message[])
      .map(message => ({ ...message, modelo: this.db.prepare('SELECT modelo FROM tb_app_execucao WHERE execucao_id=?').get(message.execucao_id)?.modelo as string | null }));
  }
  addMessage(session: string, execution: string, role: Message['papel'], content: string): Message {
    const row = this.db.prepare('SELECT COALESCE(MAX(sequencia), 0) + 1 AS proxima FROM tb_app_mensagem WHERE sessao_id = ?').get(session)!;
    const message: Message = { mensagem_id: randomUUID(), sessao_id: session, execucao_id: execution, papel: role, conteudo: content, sequencia: Number(row.proxima), criacao_timestamp: now() };
    this.db.prepare('INSERT INTO tb_app_mensagem (mensagem_id, sessao_id, execucao_id, papel, conteudo, sequencia, criacao_timestamp) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(message.mensagem_id, session, execution, role, content, message.sequencia, message.criacao_timestamp);
    return message;
  }
  checkpointMessage(message: Message): void {
    this.db.prepare('UPDATE tb_app_mensagem SET conteudo = ? WHERE mensagem_id = ?').run(message.conteudo, message.mensagem_id);
  }
  startExecution(session: string, prompt: string): { id: string; message: Message } {
    return this.transaction(() => {
      const id = randomUUID();
      this.db.prepare('INSERT INTO tb_app_execucao (execucao_id, sessao_id, estado, inicio_timestamp) VALUES (?, ?, ?, ?)').run(id, session, 'executando', now());
      const settings = this.session(session);
      const baseline = settings.sessao_externa_id ? this.db.prepare('SELECT uso_json FROM tb_app_consumo_base WHERE agente_id=? AND sessao_externa_id=?').get(settings.agente_id, settings.sessao_externa_id)?.uso_json : JSON.stringify({ ...emptyUsage(), custo_usd: 0 });
      this.db.prepare('UPDATE tb_app_execucao SET uso_base_json=? WHERE execucao_id=?').run(baseline ? String(baseline) : null, id);
      this.db.prepare('UPDATE tb_app_execucao SET configuracao_json=? WHERE execucao_id=?').run(JSON.stringify({ modelo: settings.modelo, esforco: settings.esforco, modo_acesso: settings.modo_acesso }), id);
      const message = this.addMessage(session, id, 'usuario', prompt);
      this.setState(session, 'executando'); this.event(session, id, 'execucao.iniciada');
      return { id, message };
    });
  }
  finishExecution(session: string, id: string, state: ExecutionState, code: number | null, error: string | null): void {
    this.db.prepare('UPDATE tb_app_execucao SET estado = ?, fim_timestamp = ?, codigo_saida = ?, erro = ? WHERE execucao_id = ?')
      .run(state, now(), code, error, id);
    this.event(session, id, `execucao.${state}`);
  }
  private event(session: string, execution: string, type: string): void {
    this.db.prepare('INSERT INTO tb_app_evento (evento_id, sessao_id, execucao_id, tipo, sequencia, criacao_timestamp) SELECT ?, ?, ?, ?, COALESCE(MAX(sequencia), 0) + 1, ? FROM tb_app_evento WHERE sessao_id = ?')
      .run(randomUUID(), session, execution, type, now(), session);
  }
  notice(session: string, execution: string, type: NoticeType): Notice | null {
    const s = this.session(session); const project = this.db.prepare('SELECT nome FROM tb_app_projeto WHERE projeto_id = ?').get(s.projeto_id)!;
    const labels = { concluida: 'Tarefa concluída', falhou: 'Falha na tarefa', cancelada: 'Tarefa cancelada', interrompida: 'Processo interrompido', aprovacao: 'Aprovação pendente' };
    const value: Notice = { notificacao_id: randomUUID(), sessao_id: session, execucao_id: execution, tipo: type,
      titulo: `${project.nome} · ${s.nome} · ${s.agente_id} — ${labels[type]}`, lida: false, criacao_timestamp: now() };
    const result = this.db.prepare('INSERT OR IGNORE INTO tb_app_notificacao (notificacao_id, sessao_id, execucao_id, tipo, titulo, criacao_timestamp) VALUES (?, ?, ?, ?, ?, ?)')
      .run(value.notificacao_id, session, execution, type, value.titulo, value.criacao_timestamp);
    return Number(result.changes) ? value : null;
  }
  notices(): Notice[] {
    return this.db.prepare(`SELECT ${noticeColumns} FROM tb_app_notificacao ORDER BY criacao_timestamp DESC LIMIT 500`).all()
      .map(row => ({ ...row, lida: Boolean(row.lida) })) as unknown as Notice[];
  }
  readNotice(id: string | null): void {
    if (id) this.db.prepare('UPDATE tb_app_notificacao SET lida = 1 WHERE notificacao_id = ?').run(id);
    else this.db.prepare('UPDATE tb_app_notificacao SET lida = 1').run();
  }
  openNotifiedSession(id: string, noticeId?: string): { sessao: Session; projeto: Project } {
    const sessao = this.session(id);
    if (noticeId && !this.db.prepare('SELECT 1 FROM tb_app_notificacao WHERE notificacao_id=? AND sessao_id=?').get(noticeId, id)) throw new Error('Notificação não pertence à sessão.');
    const row = this.db.prepare('SELECT projeto_id,nome,caminho_diretorio,arquivado FROM tb_app_projeto WHERE projeto_id=?').get(sessao.projeto_id)!;
    if (noticeId) this.readNotice(noticeId);
    return { sessao, projeto: { ...row, arquivado: Boolean(row.arquivado) } as unknown as Project };
  }
  recordUsage(sessionId: string, executionId: string, signal: UsageSignal): void {
    const session = this.session(sessionId);
    const execution = this.db.prepare('SELECT uso_base_json FROM tb_app_execucao WHERE sessao_id=? AND execucao_id=?').get(sessionId, executionId);
    if (!execution || !session.sessao_externa_id || session.agente_id === 'simulado') return;
    const current = cleanUsage(signal.acumulado);
    let baseline = execution.uso_base_json ? JSON.parse(String(execution.uso_base_json)) as RecordedUsage : null;
    // Unknown pre-upgrade/native history cannot be attributed to the current task.
    if (!baseline) {
      const fallback = signal.turno ? cleanUsage(signal.turno) : emptyUsage();
      baseline = { ...subtractUsage(current, fallback), custo_usd: current.custo_usd, parcial: true };
      this.db.prepare('UPDATE tb_app_execucao SET uso_base_json=? WHERE execucao_id=?').run(JSON.stringify(baseline), executionId);
    }
    if (current.total === 0 && baseline.total > 0) return;
    const reset = current.total < baseline.total;
    if (reset) {
      baseline = { ...emptyUsage(), custo_usd: 0, parcial: true };
      this.db.prepare('UPDATE tb_app_execucao SET uso_base_json=? WHERE execucao_id=?').run(JSON.stringify(baseline), executionId);
    }
    const usage: RecordedUsage = { ...subtractUsage(current, baseline), parcial: Boolean(baseline.parcial) || Boolean(signal.parcial) };
    if (baseline.parcial) usage.custo_usd = null;
    this.transaction(() => {
      this.db.prepare('UPDATE tb_app_execucao SET uso_json=? WHERE execucao_id=?').run(JSON.stringify(usage), executionId);
      this.db.prepare('INSERT INTO tb_app_consumo_base (agente_id,sessao_externa_id,uso_json) VALUES (?,?,?) ON CONFLICT(agente_id,sessao_externa_id) DO UPDATE SET uso_json=excluded.uso_json').run(session.agente_id, session.sessao_externa_id, JSON.stringify(current));
    });
  }
  budget(): UsageBudget {
    const row = this.db.prepare("SELECT valor_json FROM tb_app_preferencia WHERE chave='orcamento'").get();
    return row ? JSON.parse(String(row.valor_json)) as UsageBudget : { limite_mensal: null, bloquear: false };
  }
  saveBudget(value: UsageBudget): UsageBudget {
    this.db.prepare("INSERT INTO tb_app_preferencia (chave,valor_json,atualizacao_timestamp) VALUES ('orcamento',?,?) ON CONFLICT(chave) DO UPDATE SET valor_json=excluded.valor_json,atualizacao_timestamp=excluded.atualizacao_timestamp").run(JSON.stringify(value), now());
    return value;
  }
  monthTokens(): number {
    return Number(this.db.prepare("SELECT COALESCE(SUM(json_extract(uso_json,'$.total')),0) AS total FROM tb_app_execucao WHERE inicio_timestamp>=?").get(budgetMonthStart())!.total);
  }
  usage(filter: UsageFilter = {}): UsageReport {
    const where = ["s.agente_id<>'simulado'"]; const args: string[] = [];
    for (const [field, operation, value] of [['e.inicio_timestamp', '>=', filter.inicio], ['e.inicio_timestamp', '<=', filter.fim], ['s.projeto_id', '=', filter.projeto_id], ['s.sessao_id', '=', filter.sessao_id], ['s.agente_id', '=', filter.agente_id]] as const) {
      if (value) { where.push(`${field}${operation}?`); args.push(value); }
    }
    const rows = this.db.prepare(`SELECT e.execucao_id,s.sessao_id,s.projeto_id,p.nome AS projeto,s.nome AS sessao,s.agente_id,e.modelo,e.inicio_timestamp,e.estado,e.uso_json FROM tb_app_execucao e JOIN tb_app_sessao s ON s.sessao_id=e.sessao_id JOIN tb_app_projeto p ON p.projeto_id=s.projeto_id WHERE ${where.join(' AND ')} ORDER BY e.inicio_timestamp DESC`).all(...args);
    const records = rows.map(({ uso_json, ...row }) => ({ ...row, uso: uso_json ? JSON.parse(String(uso_json)) : null })) as unknown as UsageRecord[];
    const totals = emptyUsage(); let measured = 0; let partial = 0; let costs = 0;
    for (const record of records) {
      if (!record.uso) continue;
      measured++; if (record.uso.parcial) partial++;
      for (const key of ['entrada', 'saida', 'cache_leitura', 'cache_escrita', 'raciocinio', 'total'] as const) totals[key] += record.uso[key];
      if (record.uso.custo_usd !== null) { totals.custo_usd = (totals.custo_usd ?? 0) + record.uso.custo_usd; costs++; }
    }
    const projects = this.db.prepare('SELECT projeto_id,nome FROM tb_app_projeto ORDER BY nome').all() as unknown as UsageReport['projetos'];
    return { registros: records.slice(0, 200), projetos: projects, totais: totals, medidas: measured, sem_medicao: records.length - measured, parciais: partial, custos_informados: costs, orcamento: this.budget(), tokens_mes: this.monthTokens() };
  }
  layout(): Layout {
    const row = this.db.prepare('SELECT valor_json FROM tb_app_preferencia WHERE chave = ?').get('layout');
    return row ? { ...defaultLayout, ...JSON.parse(String(row.valor_json)) } : { ...defaultLayout };
  }
  saveLayout(value: Layout): void {
    this.db.prepare('INSERT INTO tb_app_preferencia (chave, valor_json, atualizacao_timestamp) VALUES (?, ?, ?) ON CONFLICT(chave) DO UPDATE SET valor_json = excluded.valor_json, atualizacao_timestamp = excluded.atualizacao_timestamp')
      .run('layout', JSON.stringify(value), now());
  }
  reconcile(): void {
    this.transaction(() => {
      this.db.prepare("UPDATE tb_app_atividade SET valor_json=json_set(valor_json,'$.estado','interrompida','$.fim_timestamp',?) WHERE json_extract(valor_json,'$.estado')='executando'").run(now());
      this.db.prepare("UPDATE tb_app_aprovacao SET estado='cancelada',decisao_timestamp=? WHERE estado='pendente'").run(now());
      const running = this.db.prepare('SELECT execucao_id, sessao_id FROM tb_app_execucao WHERE estado = ?').all('executando');
      for (const row of running) {
        const session = String(row.sessao_id); const execution = String(row.execucao_id);
        this.finishExecution(session, execution, 'interrompida', null, 'O aplicativo encerrou durante esta execução. O comando não foi reenviado.');
        this.setState(session, 'interrompida');
        this.addMessage(session, execution, 'sistema', 'Execução interrompida no encerramento anterior. Verifique processos e arquivos antes de enviar outro comando.');
        this.notice(session, execution, 'interrompida');
      }
    });
  }
  close(): void { this.db.close(); }
}
