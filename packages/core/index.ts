import type { AgentAvailability, AgentSettings, ApprovalEvent, AppEvent, AxonContextProvider, Message, Session } from '../contracts';
import { Store } from '../persistence';
import { canonicalDirectory, redactDiagnostics } from '../security';
import { runProcess, type ProcessHandle, type ProcessResult } from '../processes';
import { withAxonContext } from './context';
import type { AgentRunner } from '../agents/runtime';

interface ActiveRun { handle: ProcessHandle | null; message: Message; delta: string; timer: ReturnType<typeof setInterval>; checkpoint: number; approvals: Map<string, (allowed: boolean) => void> }
export class SessionManager {
  private active = new Map<string, ActiveRun>();
  constructor(readonly store: Store, readonly agents: AgentAvailability[], private emit: (event: AppEvent | ApprovalEvent) => void,
    private simulator: { executable: string; script: string }, readonly limit = 6, private axon?: AxonContextProvider,
    private runners: Partial<Record<Session['agente_id'], AgentRunner>> = {}) {}
  get activeCount(): number { return this.active.size; }
  async createSession(projectId: string, agentId: Session['agente_id'], name: string, settings?: Partial<AgentSettings>): Promise<Session> {
    if (agentId === 'claude' && settings?.esforco && !['padrao','low','medium','high','xhigh','max'].includes(settings.esforco)) throw new Error('Esforço não suportado pelo Claude.');
    const project = this.store.projects().find(p => p.projeto_id === projectId);
    if (!project) throw new Error('Projeto não encontrado.');
    await canonicalDirectory(project.caminho_diretorio);
    if (!this.agents.find(a => a.agente_id === agentId)?.disponivel) throw new Error('Agente indisponível. Confira a instalação e a versão.');
    let session = this.store.createSession(project, agentId, name);
    if (settings) session = this.store.configureAgent(session.sessao_id, { modelo: settings.modelo ?? '', esforco: settings.esforco ?? 'padrao', modo_acesso: settings.modo_acesso ?? 'leitura' });
    this.emit({ tipo: 'estado', sessao: session }); return session;
  }
  async send(id: string, prompt: string, contextId?: string): Promise<void> {
    let session = this.store.session(id);
    const canonical = await canonicalDirectory(session.caminho_execucao);
    session = this.store.session(id);
    if (canonical !== session.caminho_execucao) throw new Error('O caminho do projeto mudou. Cadastre o diretório novamente.');
    if (session.estado === 'encerrada') throw new Error('Esta sessão foi encerrada. Crie uma nova sessão.');
    if (this.active.has(id)) throw new Error('Aguarde ou cancele a execução atual.');
    if (this.active.size >= this.limit) throw new Error(`Limite de ${this.limit} execuções simultâneas atingido. Aguarde uma tarefa terminar.`);
    const budget = this.store.budget();
    if (session.agente_id !== 'simulado' && budget.bloquear && budget.limite_mensal !== null && this.store.monthTokens() >= budget.limite_mensal) throw new Error('Limite mensal de tokens atingido. Ajuste o orçamento em Consumo para enviar novas tarefas.');
    const agent = this.agents.find(a => a.agente_id === session.agente_id);
    if (!agent?.disponivel) throw new Error('Agente indisponível.');
    if (session.axon_ativo && !this.axon) throw new Error('Integração Axon indisponível.');
    const context = this.axon?.consume(session, prompt, contextId) ?? null;
    const agentPrompt = withAxonContext(prompt, context);
    const execution = this.store.startExecution(id, prompt);
    const contextMessage = context ? this.store.addMessage(id, execution.id, 'contexto', context) : null;
    const message = this.store.addMessage(id, execution.id, 'assistente', '');
    const run: ActiveRun = { handle: null, message, delta: '', checkpoint: Date.now(), timer: setInterval(() => this.flush(id), 60), approvals: new Map() };
    this.active.set(id, run);
    this.emit({ tipo: 'mensagem', mensagem: execution.message });
    if (contextMessage) this.emit({ tipo: 'mensagem', mensagem: contextMessage });
    this.emit({ tipo: 'mensagem', mensagem: message });
    this.emit({ tipo: 'estado', sessao: this.store.session(id) });
    try {
      const onSignal = (signal: import('../agents').NormalizedSignal) => {
        if (signal.type === 'usage') {
          this.store.recordUsage(id, execution.id, signal.usage);
          this.emit({ tipo: 'consumo', sessao_id: id, execucao_id: execution.id });
        }
        if (signal.type === 'model') {
          this.store.setModel(id, execution.id, signal.model.slice(0, 300));
          message.modelo = signal.model;
          this.emit({ tipo: 'estado', sessao: this.store.session(id) });
        }
        if (signal.type === 'native') {
          if (!/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,199}$/.test(signal.id)) throw new Error('Identificador nativo inválido.');
          this.store.setExternalId(id, signal.id);
        }
        if (signal.type === 'text') {
          const available = 2 * 1024 * 1024 - message.conteudo.length;
          if (available <= 0) throw new Error('Limite da resposta excedido.');
          const text = signal.text.slice(0, available);
          message.conteudo += text; run.delta += text;
        }
      };
      const onExit = (result: ProcessResult) => this.finish(id, execution.id, result);
      if (session.agente_id !== 'simulado') {
        const runner = this.runners[session.agente_id];
        if (!runner) throw new Error('Adaptador de execução indisponível.');
        run.handle = runner({ executable: agent.executavel!, session, prompt: agentPrompt, onSignal, onExit,
          onApproval: (tool, input, signal) => this.requestApproval(id, execution.id, tool, input, signal) });
        return;
      }
      run.handle = runProcess({ executable: this.simulator.executable,
        args: [this.simulator.script],
        cwd: canonical, prompt: agentPrompt, agent: session.agente_id,
        onSignal, onExit,
      });
    } catch (error) {
      this.finish(id, execution.id, { code: null, cancelled: false, completed: false, error: error instanceof Error ? error.message : String(error) });
    }
  }
  configure(id: string, settings: AgentSettings): Session {
    const session = this.store.session(id);
    if (this.active.has(id) || session.estado === 'encerrada') throw new Error('Altere o agente quando a sessão estiver aberta e sem execução ativa.');
    if (session.agente_id === 'claude' && !['padrao','low','medium','high','xhigh','max'].includes(settings.esforco)) throw new Error('Esforço não suportado pelo Claude.');
    const updated = this.store.configureAgent(id, settings); this.emit({ tipo: 'estado', sessao: updated }); return updated;
  }
  requestApproval(id: string, execution: string, tool: string, input: Record<string, unknown>, signal?: AbortSignal): Promise<boolean> {
    const run = this.active.get(id);
    if (!run || this.store.session(id).modo_acesso !== 'aprovacao' || signal?.aborted) return Promise.resolve(false);
    const text = JSON.stringify(input, null, 2);
    if (text.length > 128 * 1024) return Promise.resolve(false);
    const value = this.store.addApproval(id, execution, tool, text);
    const result = new Promise<boolean>(resolve => {
      const abort = () => { if (run.approvals.has(value.aprovacao_id)) this.resolveApproval(id, value.aprovacao_id, false, true); };
      run.approvals.set(value.aprovacao_id, allowed => { signal?.removeEventListener('abort', abort); resolve(allowed); });
      signal?.addEventListener('abort', abort, { once: true });
    });
    this.emit({ tipo: 'aprovacao', aprovacao: value }); this.emit({ tipo: 'estado', sessao: this.store.setState(id, 'aguardando_aprovacao') });
    const notice = this.store.notice(id, execution, 'aprovacao'); if (notice) this.emit({ tipo: 'notificacao', notificacao: notice });
    return result;
  }
  resolveApproval(id: string, approvalId: string, allowed: boolean, cancelled = false): void {
    const run = this.active.get(id); const resolve = run?.approvals.get(approvalId);
    if (!run || !resolve) throw new Error('Esta aprovação já foi respondida ou não pertence à sessão.');
    run.approvals.delete(approvalId);
    const value = this.store.decideApproval(approvalId, cancelled ? 'cancelada' : allowed ? 'aprovada' : 'recusada');
    this.emit({ tipo: 'aprovacao', aprovacao: value }); this.emit({ tipo: 'estado', sessao: this.store.session(id) });
    resolve(allowed);
  }
  private flush(id: string, force = false): void {
    const run = this.active.get(id); if (!run) return;
    if (run.delta) { this.emit({ tipo: 'delta', sessao_id: id, execucao_id: run.message.execucao_id, conteudo: run.delta }); run.delta = ''; }
    if (force || Date.now() - run.checkpoint > 500) {
      this.store.checkpointMessage(run.message); run.checkpoint = Date.now();
    }
  }
  private finish(id: string, execution: string, result: ProcessResult): void {
    const run = this.active.get(id); if (!run) return;
    for (const approval of [...run.approvals.keys()]) this.resolveApproval(id, approval, false, true);
    clearInterval(run.timer); this.flush(id, true);
    const type = result.cancelled ? 'cancelada' : result.error || !result.completed ? 'falhou' : 'concluida';
    const error = result.error ? redactDiagnostics(result.error) : null;
    let system: Message | null = null;
    let notice: ReturnType<Store['notice']> = null;
    this.store.transaction(() => {
      this.store.finishExecution(id, execution, type, result.code, error);
      this.store.setState(id, type === 'concluida' ? 'ociosa' : type === 'cancelada' ? 'interrompida' : 'falhou');
      if (error && !result.cancelled) system = this.store.addMessage(id, execution, 'sistema', error);
      notice = this.store.notice(id, execution, type);
    });
    this.active.delete(id);
    this.emit({ tipo: 'mensagem', mensagem: run.message });
    if (system) this.emit({ tipo: 'mensagem', mensagem: system });
    this.emit({ tipo: 'estado', sessao: this.store.session(id) });
    if (notice) this.emit({ tipo: 'notificacao', notificacao: notice });
  }
  async cancel(id: string): Promise<void> {
    this.store.session(id);
    for (const approval of [...(this.active.get(id)?.approvals.keys() ?? [])]) this.resolveApproval(id, approval, false, true);
    await this.active.get(id)?.handle?.cancel();
  }
  closeSession(id: string): void {
    if (this.active.has(id)) throw new Error('Cancele a execução antes de encerrar a sessão.');
    this.emit({ tipo: 'estado', sessao: this.store.setState(id, 'encerrada') });
  }
  async shutdown(): Promise<void> {
    await Promise.all([...this.active.keys()].map(id => this.cancel(id)));
    const deadline = Date.now() + 8000;
    while (this.active.size && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 40));
    for (const [id, run] of this.active) { clearInterval(run.timer); this.flush(id, true); }
  }
}
