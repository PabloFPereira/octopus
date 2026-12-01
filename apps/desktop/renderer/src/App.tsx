import { useEffect, useId, useRef, useState, type CSSProperties, type FormEvent, type ReactNode } from 'react';
import { Activity, ArrowDown, ArrowRight, Bell, BellOff, Check, CheckCheck, ChevronDown, ChevronRight, Circle, Columns2, Copy, Folder, FolderGit2, FolderPlus, GitBranch, Layers3, LoaderCircle, MessageSquare, Moon, Plus, Search, Send, Settings2, ShieldCheck, Square, Sun, Terminal, Trash2, X } from 'lucide-react';
import type { AgentId, AgentSettings as Settings, Approval, AppEvent, GitStatus, Layout, Message, Project, Session, Snapshot } from '../../../../packages/contracts';
import { isSessionBusy } from '../../../../packages/contracts/state';
import { AxonControls, AxonReview, useAxon } from './AxonControls';
import { AgentFields, AgentSettings, defaultSettings, modeNames } from './AgentSettings';
import { ApprovalCards } from './ApprovalCards';
import { MarkdownMessage } from './MarkdownMessage';
import { Pencil } from 'lucide-react';
import { BarChart3, PanelLeftClose, PanelLeftOpen, ChevronsDownUp } from 'lucide-react';
import { SessionUsage, UsagePanel } from './UsagePanel';
import { ComposerPopover } from './ComposerPopover';
import { LocalServersPanel } from './LocalServersPanel';
import { ExecutionActivity, useActivities } from './ExecutionActivity';
import { Server } from 'lucide-react';
import { WorkspacePanel, useWorkspace } from './WorkspacePanel';
import { version as appVersion } from '../../../../package.json';

function OctopusLogo({ size = 32 }: { size?: number }) { return <img src="./octopus-mark.svg" width={size} height={size} alt="" aria-hidden="true" className="octopus-logo" />; }
const api = window.octopus;
const stateLabels: Record<Session['estado'], string> = { ociosa: 'Pronta', executando: 'Executando', aguardando_aprovacao: 'Aprovação pendente', falhou: 'Falhou', interrompida: 'Interrompida', encerrada: 'Encerrada' };
const agentNames = { simulado: 'Simulado', codex: 'Codex', claude: 'Claude Code' };
const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error)).replace(/^Error invoking remote method '[^']+': (?:Error: )?/, '');
function mergeMessages(existing: Message[], incoming: Message[]): Message[] {
  const map = new Map(existing.map(m => [m.mensagem_id, m]));
  for (const message of incoming) {
    const current = map.get(message.mensagem_id);
    if (!current || message.conteudo.length >= current.conteudo.length) map.set(message.mensagem_id, message);
  }
  return [...map.values()].sort((a, b) => a.sequencia - b.sequencia);
}
function AgentIcon({ agent }: { agent: AgentId }) { return <span className={`agent-icon ${agent}`} aria-hidden="true">{agent === 'claude' ? '✳' : agent === 'codex' ? '⌘' : <Terminal size={15} />}</span>; }
function StatusDot({ state }: { state: Session['estado'] }) { return <span className={`status-dot ${state}`} title={stateLabels[state]} />; }

export function App() {
  const [data, setData] = useState<Snapshot | null>(null);
  const [layout, setLayout] = useState<Layout | null>(null);
  const [messages, setMessages] = useState<Record<string, Message[]>>({});
  const [modal, setModal] = useState<'projeto' | 'sessao' | null>(null);
  const [panel, setPanel] = useState<'notificacoes' | 'configuracoes' | 'uso' | 'servidores' | null>(null);
  const [serverRevision, setServerRevision] = useState(0);
  const [usageRevision, setUsageRevision] = useState(0); const [usageSession, setUsageSession] = useState<string>();
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [focusRevision, setFocusRevision] = useState(0);
  const navigation = useRef(0);
  const drawer = useRef<HTMLElement>(null); const projectList = useRef<HTMLDivElement>(null);
  const [filter, setFilter] = useState('');
  const [error, setError] = useState('');
  const [bootError, setBootError] = useState('');
  const [busy, setBusy] = useState(false);
  const [selectedProject, setSelectedProject] = useState('');
  const layoutRef = useRef(layout); layoutRef.current = layout;
  const openRef = useRef<(id: string) => void>(() => {});
  const notifiedRef = useRef<(id: string, noticeId?: string) => void>(() => {});
  const fail = (cause: unknown) => setError(errorText(cause));
  const openSession = (id: string) => {
    navigation.current++;
    const projectId = data?.sessoes.find(s => s.sessao_id === id)?.projeto_id;
    setLayout(old => old && ({ ...old, ativa: id, abertas: old.abertas.includes(id) ? old.abertas : [...old.abertas, id], projetos_recolhidos: (old.projetos_recolhidos ?? []).filter(value => value !== projectId) }));
    if (projectId) setSelectedProject(projectId);
  };
  const openNotified = async (id: string, noticeId?: string) => {
    const request = ++navigation.current;
    setPanel(null); setModal(null); setFilter('');
    try {
      const result = await api.abrirSessaoNotificada(id, noticeId);
      if (navigation.current !== request) return;
      setData(old => old && ({ ...old, projetos: old.projetos.some(p => p.projeto_id === result.projeto.projeto_id) ? old.projetos.map(p => p.projeto_id === result.projeto.projeto_id ? result.projeto : p) : [...old.projetos, result.projeto], sessoes: [...old.sessoes.filter(s => s.sessao_id !== id), result.sessao].sort((a, b) => a.criacao_timestamp.localeCompare(b.criacao_timestamp)), notificacoes: old.notificacoes.map(n => n.notificacao_id === noticeId ? { ...n, lida: true } : n) }));
      setSelectedProject(result.projeto.projeto_id);
      setLayout(old => old && ({ ...old, ativa: id, abertas: old.abertas.includes(id) ? old.abertas : [...old.abertas, id], projetos_recolhidos: (old.projetos_recolhidos ?? []).filter(value => value !== result.projeto.projeto_id) }));
      setFocusRevision(value => value + 1);
    } catch (cause) { fail(cause); }
  };
  openRef.current = openSession;
  notifiedRef.current = (id, noticeId) => { void openNotified(id, noticeId); };
  useEffect(() => {
    if (!api) { setBootError('Abra o Octopus pelo aplicativo desktop: npm run dev.'); return; }
    let disposed = false;
    const pending: AppEvent[] = []; let initialized = false;
    const receive = (event: AppEvent) => {
      if (!initialized) { pending.push(event); return; }
      if (event.tipo === 'estado') setData(old => old && ({ ...old, sessoes: [...old.sessoes.filter(s => s.sessao_id !== event.sessao.sessao_id), event.sessao].sort((a, b) => a.criacao_timestamp.localeCompare(b.criacao_timestamp)) }));
      if (event.tipo === 'notificacao') setData(old => old && ({ ...old, notificacoes: [event.notificacao, ...old.notificacoes.filter(n => n.notificacao_id !== event.notificacao.notificacao_id)].slice(0, 500) }));
      if (event.tipo === 'aprovacao') setData(old => old && ({ ...old, aprovacoes: [...(old.aprovacoes ?? []).filter(a => a.aprovacao_id !== event.aprovacao.aprovacao_id), event.aprovacao] }));
      if (event.tipo === 'mensagem') setMessages(old => ({ ...old, [event.mensagem.sessao_id]: mergeMessages(old[event.mensagem.sessao_id] ?? [], [event.mensagem]) }));
      if (event.tipo === 'delta') setMessages(old => ({ ...old, [event.sessao_id]: (old[event.sessao_id] ?? []).map(m => m.execucao_id === event.execucao_id && m.papel === 'assistente' ? { ...m, conteudo: m.conteudo + event.conteudo } : m) }));
      if (event.tipo === 'consumo') setUsageRevision(value => value + 1);
      if (event.tipo === 'servidores') setServerRevision(value => value + 1);
      if (event.tipo === 'foco') notifiedRef.current(event.sessao_id, event.notificacao_id);
    };
    const unsubscribe = api.escutar(receive);
    api.carregar().then(snapshot => {
      if (disposed) return;
      setData(snapshot); setLayout(snapshot.layout); initialized = true;
      for (const event of pending) receive(event);
      if (snapshot.foco_pendente) notifiedRef.current(snapshot.foco_pendente.sessao_id, snapshot.foco_pendente.notificacao_id);
      else if (snapshot.layout.ativa) {
        const session = snapshot.sessoes.find(s => s.sessao_id === snapshot.layout.ativa);
        if (session && !snapshot.projetos.some(p => p.projeto_id === session.projeto_id)) notifiedRef.current(session.sessao_id);
      }
    }).catch(cause => setBootError(errorText(cause)));
    return () => { disposed = true; unsubscribe(); };
  }, []);
  useEffect(() => {
    if (!layout || !api) return;
    const timer = setTimeout(() => { api.salvarLayout(layout).catch(fail); }, 200);
    return () => clearTimeout(timer);
  }, [layout]);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (document.querySelector('dialog[open], [role="dialog"]')) return;
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'n') { event.preventDefault(); setModal('sessao'); }
      if ((event.ctrlKey || event.metaKey) && event.shiftKey && event.key.toLowerCase() === 'd') { event.preventDefault(); setLayout(old => old && ({ ...old, dividido: !old.dividido })); }
      if ((event.ctrlKey || event.metaKey) && /^[1-6]$/.test(event.key)) {
        event.preventDefault(); const id = layoutRef.current?.abertas[Number(event.key) - 1]; if (id) openRef.current(id);
      }
      if (event.key === 'Escape') { setModal(null); setPanel(null); }
    };
    document.addEventListener('keydown', onKey); return () => document.removeEventListener('keydown', onKey);
  }, []);
  useEffect(() => { document.documentElement.dataset.theme = layout?.tema ?? 'escuro'; }, [layout?.tema]);
  useEffect(() => { projectList.current?.querySelector('.session-nav.active')?.scrollIntoView({ block: 'nearest' }); }, [layout?.ativa, focusRevision]);
  useEffect(() => {
    if (!panel) return;
    const previous = document.activeElement as HTMLElement;
    drawer.current?.querySelector<HTMLElement>('button')?.focus();
    const trap = (event: KeyboardEvent) => {
      if (event.key === 'Escape') { event.preventDefault(); setPanel(null); return; }
      if (event.key !== 'Tab') return;
      const nodes = drawer.current?.querySelectorAll<HTMLElement>('button:not(:disabled),input:not(:disabled),select:not(:disabled),textarea:not(:disabled),[tabindex="0"]');
      if (!nodes?.length) return;
      if (event.shiftKey && document.activeElement === nodes[0]) { event.preventDefault(); nodes[nodes.length - 1].focus(); }
      else if (!event.shiftKey && document.activeElement === nodes[nodes.length - 1]) { event.preventDefault(); nodes[0].focus(); }
    };
    document.addEventListener('keydown', trap);
    return () => { document.removeEventListener('keydown', trap); if (previous?.isConnected) previous.focus({ preventScroll: true }); };
  }, [panel]);
  const loadMessages = async (id: string) => {
    try { const result = await api.mensagens(id); setMessages(old => ({ ...old, [id]: mergeMessages(old[id] ?? [], result) })); } catch (cause) { fail(cause); }
  };
  const withBusy = async (action: () => Promise<void>) => { setBusy(true); setError(''); try { await action(); } catch (cause) { fail(cause); } finally { setBusy(false); } };

  if (bootError) return <div className="boot"><OctopusLogo size={44} /><h1>Não foi possível abrir o Octopus</h1><p>{bootError}</p></div>;
  if (!data || !layout) return <div className="boot"><OctopusLogo size={44} /><LoaderCircle className="spin" /><p>Preparando sua central…</p></div>;
  const sessions = data.sessoes;
  const running = sessions.filter(s => isSessionBusy(s.estado)).length;
  const unread = data.notificacoes.filter(n => !n.lida).length;
  const opened = layout.abertas.map(id => sessions.find(s => s.sessao_id === id)).filter((s): s is Session => Boolean(s));
  const active = sessions.find(s => s.sessao_id === layout.ativa);
  const second = opened.find(s => s.sessao_id !== active?.sessao_id);
  const closeTab = (id: string) => setLayout(old => {
    if (!old) return old; const abertas = old.abertas.filter(value => value !== id);
    return { ...old, abertas, ativa: old.ativa === id ? abertas.at(-1) ?? null : old.ativa };
  });
  const projectName = (id: string) => data.projetos.find(p => p.projeto_id === id)?.nome ?? 'Projeto arquivado';
  const panelTitle = panel === 'notificacoes' ? 'Notificações' : panel === 'uso' ? 'Consumo de tokens' : panel === 'servidores' ? 'Servidores locais' : 'Configurações';
  const toggleProject = (id: string) => setLayout(old => old && ({ ...old, projetos_recolhidos: (old.projetos_recolhidos ?? []).includes(id) ? old.projetos_recolhidos!.filter(value => value !== id) : [...(old.projetos_recolhidos ?? []), id] }));

  return <div className={`app-shell ${layout.sidebar_oculta ? 'sidebar-hidden' : ''}`} style={{ '--sidebar-width': `${layout.largura_sidebar ?? 270}px` } as CSSProperties}>
    <header className="topbar">
      <button className="icon-button sidebar-toggle" aria-label={layout.sidebar_oculta ? "Expandir lista de projetos" : "Recolher lista de projetos"} title="Mostrar ou ocultar projetos" onClick={() => setLayout({ ...layout, sidebar_oculta: !layout.sidebar_oculta })}>{layout.sidebar_oculta ? <PanelLeftOpen size={19} /> : <PanelLeftClose size={19} />}</button><div className="brand"><div className="brand-symbol"><OctopusLogo size={34} /></div><span>octopus<span className="brand-period">.</span></span></div>
      <div className="workspace"><span className="workspace-icon">P</span> Workspace pessoal <ChevronDown size={13} /></div>
      <div className="topbar-right"><button className={`usage-nav ${panel === "servidores" ? "selected" : ""}`} aria-label="Servidores locais" title="Administrar localhost e servidores locais" onClick={() => setPanel(panel === "servidores" ? null : "servidores")}><Server size={17} /><span>Localhost</span></button><button className={`usage-nav ${panel === "uso" ? "selected" : ""}`} aria-label="Consumo de tokens" onClick={() => { setUsageSession(undefined); setPanel(panel === "uso" ? null : "uso"); }}><BarChart3 size={17} /><span>Consumo</span></button><span className="local-indicator"><span /> Local</span><span className="top-divider" /><button className={`icon-button ${panel === 'notificacoes' ? 'selected' : ''}`} aria-label="Notificações" onClick={() => setPanel(panel === 'notificacoes' ? null : 'notificacoes')}><Bell size={18} />{unread > 0 && <span className="notification-badge">{unread}</span>}</button><button className="avatar" onClick={() => setPanel(panel === 'configuracoes' ? null : 'configuracoes')} aria-label="Preferências">P</button></div>
    </header>
    <aside className="sidebar" aria-label="Lista de projetos" aria-hidden={layout.sidebar_oculta || undefined}>
      <div className="sidebar-overview"><span className="section-label">CENTRAL DE COMANDO</span><div><h1>Seus projetos</h1><button className="icon-button" aria-label="Recolher todos os projetos" title="Recolher todos os projetos" onClick={() => setLayout({ ...layout, projetos_recolhidos: data.projetos.map(p => p.projeto_id) })}><ChevronsDownUp size={16} /></button><button className="icon-button" aria-label="Cadastrar projeto" title="Cadastrar projeto" onClick={() => setModal('projeto')}><Plus size={17} /></button></div></div>
      <label className="search"><Search size={15} /><input aria-label="Buscar projetos e sessões" placeholder="Buscar projeto ou sessão…" value={filter} onChange={e => { const value = e.target.value; setFilter(value); if (value) setLayout(old => old && ({ ...old, projetos_recolhidos: (old.projetos_recolhidos ?? []).filter(id => { const project = data.projetos.find(p => p.projeto_id === id); return !project?.nome.toLowerCase().includes(value.toLowerCase()) && !sessions.some(s => s.projeto_id === id && s.nome.toLowerCase().includes(value.toLowerCase())); }) })); }} /><kbd>⌕</kbd></label>
      <div className="project-list" ref={projectList}>
        {data.projetos.filter(p => p.nome.toLowerCase().includes(filter.toLowerCase()) || sessions.some(s => s.projeto_id === p.projeto_id && s.nome.toLowerCase().includes(filter.toLowerCase()))).map(project => {
          const expanded = !(layout.projetos_recolhidos ?? []).includes(project.projeto_id);
          const children = sessions.filter(s => s.projeto_id === project.projeto_id && s.estado !== 'encerrada');
          return <div className="project-group" key={project.projeto_id}>
            <div className="project-heading"><button className="project-toggle" aria-label={`${expanded ? 'Recolher' : 'Expandir'} projeto ${project.nome}`} aria-expanded={expanded} onClick={() => toggleProject(project.projeto_id)}>{expanded ? <ChevronDown size={14} /> : <ChevronRight size={14} />}<FolderGit2 size={17} /><span title={project.caminho_diretorio}>{project.nome}</span><small>{children.length}</small></button><button className="mini-button" aria-label={`Nova sessão em ${project.nome}`} disabled={project.arquivado} onClick={() => { setSelectedProject(project.projeto_id); setModal('sessao'); }}><Plus size={15} /></button></div>
            {expanded && <div className="project-sessions">{children.map(s => <button key={s.sessao_id} data-session-id={s.sessao_id} className={`session-nav ${active?.sessao_id === s.sessao_id ? 'active' : ''}`} onClick={() => openSession(s.sessao_id)}><StatusDot state={s.estado} /><span><strong>{s.nome}</strong><small>{agentNames[s.agente_id]}</small></span>{data.notificacoes.some(n => n.sessao_id === s.sessao_id && !n.lida) && <span className="unread-dot" />}</button>)}{!children.length && !project.arquivado && <button className="project-empty" onClick={() => { setSelectedProject(project.projeto_id); setModal('sessao'); }}><Plus size={13} /> Criar primeira sessão</button>}{project.arquivado && <p className="project-empty">Histórico de projeto arquivado</p>}</div>}
          </div>;
        })}
        {data.projetos.length === 0 && <div className="sidebar-empty"><Folder size={25} /><p>Um lugar para cada projeto.<br />Comece adicionando uma pasta.</p></div>}
        <button className="add-project" onClick={() => setModal('projeto')}><Plus size={15} /> Adicionar projeto</button>
      </div>
      <div className="sidebar-bottom"><div className="capacity"><div><Activity size={14} /><span>Execuções paralelas</span><b>{running}<span> / 6</span></b></div><div className="capacity-slots">{Array.from({ length: 6 }, (_, i) => <span key={i} className={i < running ? 'filled' : ''} />)}</div><small>Processos independentes, contexto separado.</small></div><button className="settings-button" onClick={() => setPanel(panel === 'configuracoes' ? null : 'configuracoes')}><Settings2 size={16} /> Configurações <span>{appVersion}</span></button></div>
      <SidebarResizer width={layout.largura_sidebar ?? 270} change={width => setLayout(old => old && ({ ...old, largura_sidebar: width }))} />
    </aside>
    <main className="main-area">
      <header className="workspace-toolbar"><div className="workspace-location"><FolderGit2 size={17} /><h2 title={active ? projectName(active.projeto_id) : 'Workspace pessoal'}>{active ? projectName(active.projeto_id) : 'Tudo sob controle.'}</h2></div><div className="workspace-activity" aria-label="Atividade do workspace">{running > 0 && <span className="activity-badge"><span className="metric-dot green" />{running} executando</span>}{sessions.some(s => s.estado === 'falhou') && <span className="activity-badge failed"><span className="metric-dot red" />{sessions.filter(s => s.estado === 'falhou').length} falhas</span>}</div><button className="primary-button compact-new-session" title="Nova sessão · Ctrl N" onClick={() => setModal(data.projetos.some(p => !p.arquivado) ? 'sessao' : 'projeto')}><Plus size={15} /> Nova sessão</button></header>
      <div className="session-workspace"><div className="tabbar"><div className="tabs" role="tablist" aria-label="Sessões abertas">{opened.map(s => <div className={`tab ${s.sessao_id === active?.sessao_id ? 'active' : ''}`} key={s.sessao_id}><button role="tab" aria-selected={s.sessao_id === active?.sessao_id} onClick={() => openSession(s.sessao_id)}><StatusDot state={s.estado} />{s.nome}</button><button aria-label={`Fechar aba ${s.nome}`} className="tab-close" onClick={() => closeTab(s.sessao_id)}><X size={12} /></button></div>)}<button className="icon-button add-tab" aria-label="Nova sessão" onClick={() => setModal(data.projetos.some(p => !p.arquivado) ? 'sessao' : 'projeto')}><Plus size={16} /></button></div><button className={`icon-button split-button ${layout.dividido ? 'selected' : ''}`} aria-label="Dividir visualização" title="Dividir visualização · Ctrl Shift D" onClick={() => setLayout({ ...layout, dividido: !layout.dividido })}><Columns2 size={16} /></button></div>
      {active ? <div className={`panes ${layout.dividido && second ? 'split' : ''}`}>
        {[active, ...(layout.dividido && second ? [second] : [])].map(s => <SessionPane key={s.sessao_id} session={s} project={data.projetos.find(p => p.projeto_id === s.projeto_id)} messages={messages[s.sessao_id] ?? []} approvals={(data.aprovacoes ?? []).filter(a => a.sessao_id === s.sessao_id && a.estado === 'pendente')} prompt={drafts[s.sessao_id] ?? ''} changePrompt={value => setDrafts(old => ({ ...old, [s.sessao_id]: value }))} usageRevision={usageRevision} focusRevision={s.sessao_id === active?.sessao_id ? focusRevision : 0} openUsage={() => { setUsageSession(s.sessao_id); setPanel('uso'); }} loadMessages={loadMessages} fail={fail} muted={layout.silenciadas.includes(s.sessao_id)} mute={() => setLayout({ ...layout, silenciadas: layout.silenciadas.includes(s.sessao_id) ? layout.silenciadas.filter(id => id !== s.sessao_id) : [...layout.silenciadas, s.sessao_id] })} />)}
      </div> : <div className="welcome"><div className="welcome-mark"><OctopusLogo size={58} /><span className="welcome-spark" /></div><span className="eyebrow">MENOS JANELAS. MAIS FOCO.</span><h2>Sua próxima ideia<br />começa por aqui<span>.</span></h2><p>Organize projetos, abra sessões independentes e acompanhe<br className="desktop-break" /> o trabalho dos seus agentes em um só lugar.</p><button className="primary-button" onClick={() => setModal(data.projetos.some(p => !p.arquivado) ? 'sessao' : 'projeto')}>{data.projetos.some(p => !p.arquivado) ? <Plus size={16} /> : <FolderPlus size={16} />}{data.projetos.some(p => !p.arquivado) ? 'Criar primeira sessão' : 'Adicionar meu primeiro projeto'}<ArrowRight size={16} /></button><div className="welcome-steps"><div><span>01</span><strong>Escolha um projeto</strong><p>Conecte uma pasta local.</p></div><ChevronRight size={16} /><div><span>02</span><strong>Selecione um agente</strong><p>Claude, Codex ou simulado.</p></div><ChevronRight size={16} /><div><span>03</span><strong>Acompanhe o trabalho</strong><p>Contextos separados, em paralelo.</p></div></div><div className="welcome-note"><ShieldCheck size={14} /> Seus projetos continuam onde estão. O histórico fica no seu computador.</div></div>}
      </div>
      <footer className="statusbar"><span><span className="metric-dot green" /> Aplicação local <span className="footer-divider">/</span> {data.agentes.filter(a => a.disponivel && a.agente_id !== 'simulado').length} agentes detectados</span><span><Layers3 size={12} /> {sessions.filter(s => s.estado !== 'encerrada').length} sessões <span className="footer-divider">/</span> SQLite <span className="metric-dot purple" /></span></footer>
    </main>
    {error && <div className="error-toast" role="alert"><span>{error}</span><button className="icon-button" aria-label="Fechar erro" onClick={() => setError('')}><X size={16} /></button></div>}
    {modal && <Modal title={modal === 'projeto' ? 'Adicionar projeto' : 'Nova sessão'} subtitle={modal === 'projeto' ? 'Selecione uma pasta local para organizar o trabalho.' : 'Um agente, um diretório e um contexto independente.'} close={() => setModal(null)}>
      {modal === 'projeto' ? <ProjectForm busy={busy} submit={(name, directory) => withBusy(async () => { const project = await api.criarProjeto({ nome: name, caminho_diretorio: directory }); setData(old => old && ({ ...old, projetos: [...old.projetos, project] })); setSelectedProject(project.projeto_id); setModal('sessao'); })} fail={fail} />
        : data.projetos.some(p => !p.arquivado) ? <SessionForm data={data} initialProject={selectedProject} busy={busy} submit={(project, agent, name, settings) => withBusy(async () => { const session = await api.criarSessao({ projeto_id: project, agente_id: agent, nome: name, ...settings }); openSession(session.sessao_id); setModal(null); })} /> : <div className="modal-empty"><FolderPlus size={32} /><p>Adicione um projeto para criar sua primeira sessão.</p><button className="primary-button" onClick={() => setModal('projeto')}>Adicionar projeto</button></div>}
    </Modal>}
    {panel && <><div className="drawer-backdrop" onClick={() => setPanel(null)} /><aside ref={drawer} role="dialog" aria-modal="true" className={`drawer ${panel === "uso" ? "usage-drawer" : panel === "servidores" ? "servers-drawer" : ""}`} aria-label={panel === "notificacoes" ? "Central de notificações" : panelTitle}><div className="drawer-heading"><div><span className="section-label">WORKSPACE PESSOAL</span><h2>{panelTitle}</h2></div><button className="icon-button" aria-label="Fechar painel" onClick={() => setPanel(null)}><X size={18} /></button></div>
      {panel === 'servidores' ? <LocalServersPanel projects={data.projetos} initialProject={active?.projeto_id ?? selectedProject} revision={serverRevision} fail={fail} addProject={() => { setPanel(null); setModal('projeto'); }} /> : panel === 'uso' ? <UsagePanel projects={data.projetos} revision={usageRevision} initialSession={usageSession} openSession={id => void openNotified(id)} fail={fail} /> : panel === 'notificacoes' ? <><div className="drawer-toolbar"><span>{unread} não lidas</span><button className="text-button" onClick={() => withBusy(async () => { await api.lerNotificacao(null); setData(old => old && ({ ...old, notificacoes: old.notificacoes.map(n => ({ ...n, lida: true })) })); })}><CheckCheck size={14} /> Marcar todas como lidas</button></div><div className="notice-list">{data.notificacoes.map(n => <button className={`notice ${n.lida ? '' : 'unread'}`} key={n.notificacao_id} onClick={() => void openNotified(n.sessao_id, n.notificacao_id)}><span className={`notice-icon ${n.tipo}`}>{n.tipo === 'concluida' ? <Check size={17} /> : <Activity size={17} />}</span><span><strong>{n.titulo}</strong><small>{new Date(n.criacao_timestamp).toLocaleString('pt-BR')}</small></span><ChevronRight size={15} /></button>)}{!data.notificacoes.length && <div className="drawer-empty"><Bell size={30} /><h3>Você está em dia.</h3><p>Conclusões, falhas e interrupções<br />aparecem aqui, mesmo em outra aba.</p></div>}</div></> : <div className="settings-content"><h3>Aparência</h3><div className="theme-switch"><button className={layout.tema === 'escuro' ? 'chosen' : ''} onClick={() => setLayout({ ...layout, tema: 'escuro' })}><Moon size={17} /> Escuro</button><button className={layout.tema === 'claro' ? 'chosen' : ''} onClick={() => setLayout({ ...layout, tema: 'claro' })}><Sun size={17} /> Claro</button></div><label className="checkbox-row"><input type="checkbox" checked={layout.som} onChange={e => setLayout({ ...layout, som: e.target.checked })} /> Som nas notificações nativas</label><h3>Agentes instalados</h3>{data.agentes.map(a => <div className="agent-setting" key={a.agente_id}><div><AgentIcon agent={a.agente_id} /><strong>{a.nome}</strong><span className={`metric-dot ${a.disponivel ? 'green' : 'red'}`} /></div><small>{a.versao ?? a.motivo}</small><p>{a.capacidades.politica}</p><span className="capability">{a.capacidades.aprovacao ? "Aprovação interativa disponível" : "Sem aprovação interativa"}</span></div>)}<h3>Projetos</h3>{data.projetos.map(p => <div className="project-setting" key={p.projeto_id}><span>{p.nome}</span><button className="icon-button" title="Arquivar projeto (encerre as sessões primeiro)" aria-label={`Arquivar ${p.nome}`} onClick={() => withBusy(async () => { await api.arquivarProjeto(p.projeto_id); setData(old => old && ({ ...old, projetos: old.projetos.filter(item => item.projeto_id !== p.projeto_id) })); })}><Trash2 size={14} /></button></div>)}<p className="settings-note">Os agentes usam as CLIs locais para executar comandos e editar arquivos. Configure modelo, esforço e permissões em cada sessão.</p></div>}
    </aside></>}
  </div>;
}

function Modal({ title, subtitle, close, children }: { title: string; subtitle: string; close: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const before = document.activeElement as HTMLElement;
    (ref.current?.querySelector<HTMLElement>('input, select, textarea') ?? ref.current?.querySelector<HTMLElement>('button'))?.focus();
    const trap = (event: KeyboardEvent) => {
      if (event.key === 'Escape') { event.preventDefault(); close(); return; }
      if (event.key !== 'Tab') return;
      const focusable = ref.current?.querySelectorAll<HTMLElement>('button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled)');
      if (!focusable?.length) return;
      const first = focusable[0]; const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
    };
    document.addEventListener('keydown', trap);
    return () => { before?.focus(); document.removeEventListener('keydown', trap); };
  }, []);
  return <div className="modal-backdrop" onMouseDown={e => { if (e.target === e.currentTarget) close(); }}><div ref={ref} className="modal" role="dialog" aria-modal="true" aria-labelledby="modal-title"><button className="icon-button modal-close" aria-label="Fechar formulário" onClick={close}><X size={18} /></button><div className="modal-symbol"><OctopusLogo size={32} /></div><h2 id="modal-title">{title}</h2><p className="modal-subtitle">{subtitle}</p>{children}</div></div>;
}
function ProjectForm({ submit, fail, busy }: { submit: (name: string, directory: string) => Promise<void>; fail: (error: unknown) => void; busy: boolean }) {
  const [name, setName] = useState(''); const [directory, setDirectory] = useState('');
  const select = async () => { try { const value = await api.selecionarDiretorio(); if (value) { setDirectory(value); if (!name) setName(value.split(/[\\/]/).filter(Boolean).at(-1) ?? 'Projeto'); } } catch (error) { fail(error); } };
  return <form onSubmit={e => { e.preventDefault(); void submit(name, directory); }}><label>Nome do projeto<input autoFocus required maxLength={100} placeholder="Ex.: Minha aplicação" value={name} onChange={e => setName(e.target.value)} /></label><label>Diretório local<div className="directory-input"><input required placeholder="C:\\Projetos\\minha-aplicacao" value={directory} onChange={e => setDirectory(e.target.value)} /><button type="button" aria-label="Selecionar pasta" onClick={select}><Folder size={17} /></button></div></label><p className="form-note"><ShieldCheck size={15} /> Selecione uma pasta em que você confia. Os agentes usam a autenticação oficial já configurada.</p><button className="primary-button form-submit" disabled={busy || !name.trim() || !directory.trim()}>{busy ? <LoaderCircle size={16} className="spin" /> : <Plus size={16} />} Adicionar projeto</button></form>;
}
function SessionForm({ data, initialProject, submit, busy }: { data: Snapshot; initialProject: string; submit: (project: string, agent: AgentId, name: string, settings: Settings) => Promise<void>; busy: boolean }) {
  const availableProjects = data.projetos.filter(p => !p.arquivado);
  const [project, setProject] = useState(availableProjects.some(p => p.projeto_id === initialProject) ? initialProject : availableProjects[0]?.projeto_id ?? '');
  const [agent, setAgent] = useState<AgentId>('simulado'); const [name, setName] = useState('');
  const [settings, setSettings] = useState<Settings>(defaultSettings);
  const available = data.agentes.find(a => a.agente_id === agent);
  return <form onSubmit={e => { e.preventDefault(); void submit(project, agent, name.trim() || `Sessão ${agentNames[agent]}`, settings); }}><label>Projeto<select value={project} onChange={e => setProject(e.target.value)}>{availableProjects.map(p => <option key={p.projeto_id} value={p.projeto_id}>{p.nome}</option>)}</select></label><label>Agente</label><div className="agent-choices">{data.agentes.map(a => <button className={agent === a.agente_id ? 'chosen' : ''} type="button" key={a.agente_id} disabled={!a.disponivel} title={a.motivo ?? a.capacidades.politica} onClick={() => { setAgent(a.agente_id); setSettings(defaultSettings); }}><AgentIcon agent={a.agente_id} /><strong>{a.nome}</strong><small>{a.disponivel ? a.agente_id === 'simulado' ? 'Sem consumo de IA' : 'Instalado' : 'Indisponível'}</small>{agent === a.agente_id && <Check size={13} className="choice-check" />}</button>)}</div><label>Nome da sessão <span className="optional">opcional</span><input maxLength={100} placeholder={`Sessão ${agentNames[agent]}`} value={name} onChange={e => setName(e.target.value)} /></label><AgentFields agent={agent} value={settings} change={setSettings} disabled={busy} /><p className="form-note"><ShieldCheck size={15} /> {agent === 'simulado' ? available?.capacidades.politica : 'Mensagens e contexto poderão ser enviados ao provedor configurado. A configuração pode ser alterada entre tarefas.'}</p><button className="primary-button form-submit" disabled={busy}>{busy ? <LoaderCircle size={16} className="spin" /> : <Plus size={16} />} Criar sessão</button></form>;
}

function SessionPane({ session, project, messages, approvals, loadMessages, fail, muted, mute, prompt, changePrompt, usageRevision, focusRevision, openUsage }: { session: Session; project?: Project; messages: Message[]; approvals: Approval[]; loadMessages: (id: string) => Promise<void>; fail: (error: unknown) => void; muted: boolean; mute: () => void; prompt: string; changePrompt: (value: string) => void; usageRevision: number; focusRevision: number; openUsage: () => void }) {
  const composerId = useId();
  const [renaming, setRenaming] = useState(false);
  const setPrompt = changePrompt; const [sending, setSending] = useState(false); const [copied, setCopied] = useState('');
  const [technical, setTechnical] = useState(false); const [git, setGit] = useState<GitStatus | null>(null); const [gitBusy, setGitBusy] = useState(false);
  const scroller = useRef<HTMLDivElement>(null); const follow = useRef(true);
  const running = isSessionBusy(session.estado); const closed = session.estado === 'encerrada';
  const axon = useAxon(session, fail);
  const workspace = useWorkspace(session);
  const [workspaceOpen,setWorkspaceOpen] = useState(false);
  const activities = useActivities(session.sessao_id);
  const currentExecution = messages.at(-1)?.execucao_id;
  useEffect(() => { if (focusRevision) { follow.current = true; if (scroller.current) scroller.current.scrollTop = scroller.current.scrollHeight; } }, [focusRevision]);
  useEffect(() => { void loadMessages(session.sessao_id); }, [session.sessao_id]);
  useEffect(() => { if (follow.current && scroller.current) scroller.current.scrollTop = scroller.current.scrollHeight; }, [messages, approvals.length]);
  const send = async (event?: FormEvent, contextId?: string) => {
    event?.preventDefault(); if (!prompt.trim() || running || sending || closed || axon.busy || axon.indexing || workspace.blocked) return;
    if (session.axon_ativo && !axon.automatic && !contextId) { await axon.prepare(prompt); return; }
    setSending(true);
    try { await api.enviar(session.sessao_id, prompt, contextId); setPrompt(''); axon.clear(); follow.current = true; } catch (cause) { fail(cause); } finally { setSending(false); }
  };
  const refreshGit = async () => { setGitBusy(true); try { setGit(await api.git(session.sessao_id)); } catch (cause) { fail(cause); } finally { setGitBusy(false); } };
  const copy = async (message: Message) => { try { await navigator.clipboard.writeText(message.conteudo); setCopied(message.mensagem_id); setTimeout(() => setCopied(''), 1800); } catch (cause) { fail(cause); } };
  return <section className="session-pane" aria-label={`Conversa ${session.nome}`}><header className="conversation-toolbar"><AgentIcon agent={session.agente_id} /><div className="conversation-label"><h3 title={session.nome}>{session.nome}</h3><span className="context-agent">{agentNames[session.agente_id]}</span></div><button className="icon-button rename-compact" aria-label="Renomear sessão" title="Renomear sessão" onClick={() => setRenaming(true)}><Pencil size={13} /></button><div className="session-context"><ComposerPopover label="Detalhes da sessão" title="Detalhes da sessão" placement="bottom" trigger={<><Folder size={14} /><span>Detalhes</span><ChevronDown size={12} /></>}>{() => <dl className="session-facts"><dt>Projeto</dt><dd>{project?.nome ?? 'Projeto arquivado'}</dd><dt>Diretório de trabalho</dt><dd><code>{session.caminho_execucao}</code></dd><dt>Execução</dt><dd><ShieldCheck size={13} />{session.agente_id === 'simulado' ? 'Demonstração local' : modeNames[session.modo_acesso]}</dd>{session.agente_id === 'claude' && <dd className="context-note">Claude não possui sandbox do sistema operacional nesta integração.</dd>}</dl>}</ComposerPopover></div><div className={`state-pill ${session.estado}`}><StatusDot state={session.estado} />{stateLabels[session.estado]}</div><button className={`icon-button ${muted ? 'selected' : ''}`} onClick={mute} aria-label={muted ? 'Ativar notificações da sessão' : 'Silenciar sessão'}>{muted ? <BellOff size={15} /> : <Bell size={15} />}</button></header>
    <div className="chat-scroll" style={{ display: workspaceOpen ? 'none' : undefined }} ref={scroller} onScroll={() => { const el = scroller.current; if (el) follow.current = el.scrollHeight - el.scrollTop - el.clientHeight < 100; }}>
      {!messages.length && <div className="chat-empty"><div className="chat-empty-icon"><MessageSquare size={24} /></div><h3>Um novo contexto. Novas possibilidades.</h3><p>{session.agente_id === 'simulado' ? 'Envie uma mensagem para experimentar o streaming local. Esta sessão não chama um modelo de IA.' : session.modo_acesso === 'leitura' ? 'Descreva o que você quer investigar. Para implementar alterações, selecione Pedir aprovação ou Executar direto na configuração do agente.' : 'Descreva a tarefa que você quer implementar neste projeto. O agente seguirá as permissões selecionadas.'}</p><div className="suggestions">{['Como esta sessão funciona?', 'Explique a estrutura deste projeto.'].filter((_, i) => session.agente_id !== 'simulado' || i === 0).map(value => <button key={value} onClick={() => setPrompt(value)}>{value}<ArrowRight size={13} /></button>)}</div></div>}
      {session.agente_id !== 'simulado' && session.modo_acesso === 'leitura' && !closed && <div className="development-mode-hint"><ShieldCheck size={14} /><span>Esta sessão está em somente leitura.</span><button type="button" className="text-button" disabled={running || sending} onClick={() => api.configurarAgente(session.sessao_id, { modelo: session.modelo, esforco: session.esforco, modo_acesso: 'direto' }).catch(fail)}>Permitir edições e comandos</button></div>}
      {messages.map(message => message.conteudo || (message.papel === 'assistente' && ((running && message.execucao_id === currentExecution) || activities.some(row => row.execucao_id === message.execucao_id))) ? <article key={message.mensagem_id} className={`message ${message.papel}`}><div className="message-avatar">{message.papel === 'usuario' ? 'V' : message.papel === 'sistema' || message.papel === 'contexto' ? <Activity size={15} /> : <AgentIcon agent={session.agente_id} />}</div><div className="message-body"><div className="message-meta"><strong>{message.papel === 'usuario' ? 'Você' : message.papel === 'contexto' ? 'Axon · contexto enviado' : message.papel === 'sistema' ? 'Octopus' : agentNames[session.agente_id]}</strong><time>{new Date(message.criacao_timestamp).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}</time>{message.papel === 'assistente' && message.modelo && <span className="message-model">{message.modelo}</span>}<button className="icon-button copy-message" aria-label="Copiar mensagem" onClick={() => copy(message)}>{copied === message.mensagem_id ? <Check size={13} /> : <Copy size={13} />}</button></div><div className="message-content">{message.papel === 'assistente' && <ExecutionActivity entries={activities.filter(row => row.execucao_id === message.execucao_id)} running={running && message.execucao_id === currentExecution} />}{message.papel === 'contexto' ? <details className="context-history"><summary>Contexto Axon enviado</summary><pre>{message.conteudo}</pre></details> : message.conteudo ? message.papel === 'assistente' ? <MarkdownMessage content={message.conteudo} /> : message.conteudo : <span className="thinking"><LoaderCircle size={13} className="spin" /> Aguardando resposta do agente…</span>}</div></div></article> : null)}
      <ApprovalCards approvals={approvals} fail={fail} />
      {running && <div className="working-indicator"><span /><span /><span />{approvals.length ? 'Aguardando sua decisão. As outras sessões continuam.' : 'Agente trabalhando. Você pode alternar de aba.'}</div>}
    </div>
    {technical && <div className="technical-panel"><div className="technical-heading"><GitBranch size={14} /><strong>Alterações Git</strong><span>{git?.branch}</span><button className="text-button" disabled={gitBusy} onClick={refreshGit}>{gitBusy ? 'Consultando…' : 'Atualizar'}</button><button className="icon-button" aria-label="Fechar painel Git" onClick={() => setTechnical(false)}><X size={14} /></button></div>{git ? <div className="git-content">{git.erro ? <p>{git.erro}</p> : <><div className="changed-files">{git.arquivos.length ? git.arquivos.map((f, i) => <code key={i}>{f}</code>) : <p>Árvore de trabalho limpa.</p>}</div><pre>{git.diff}</pre></>}</div> : <p className="technical-loading">Consultando repositório…</p>}</div>}
    {workspaceOpen && <WorkspacePanel session={session} workspace={workspace} running={running || sending} fail={fail} close={() => setWorkspaceOpen(false)} />}
    {workspace.blocked && !workspaceOpen && <div className="workspace-blocked-hint">Sessão reservada pela fila de integração. <button className="text-button" onClick={() => setWorkspaceOpen(true)}>Abrir integração</button></div>}
    <div className="composer-area" style={{ display: workspaceOpen ? 'none' : undefined }}><div className="composer"><form id={composerId} onSubmit={send}><textarea aria-label={`Mensagem para ${session.nome}`} placeholder={closed ? 'Sessão encerrada. Crie uma nova para continuar.' : 'Descreva sua próxima tarefa…'} value={prompt} disabled={closed || sending || axon.busy || axon.indexing || workspace.blocked} rows={3} maxLength={32000} onChange={e => { setPrompt(e.target.value); axon.clear(); }} onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); void send(); } }} /></form><div className="composer-toolbar"><div className="composer-tools"><AgentSettings session={session} disabled={running || closed || sending} fail={fail} /><AxonControls session={session} axon={axon} prompt={prompt} disabled={running || closed || sending} /><SessionUsage sessionId={session.sessao_id} revision={usageRevision} open={openUsage} /></div>{running ? <button type="button" className="cancel-button" onClick={() => api.cancelar(session.sessao_id).catch(fail)}><Square size={13} /> Interromper</button> : <button form={composerId} type="submit" className="send-button" aria-label="Enviar mensagem" disabled={!prompt.trim() || sending || closed || axon.busy || axon.indexing || workspace.blocked}>{sending || axon.busy ? <LoaderCircle size={17} className="spin" /> : <Send size={17} />}</button>}</div></div><div className="composer-hint"><span>Enter para {session.axon_ativo && !axon.automatic ? 'revisar e enviar' : 'enviar'} <span>·</span> Shift Enter para nova linha</span><span>{session.agente_id === 'simulado' ? 'Demonstração local' : modeNames[session.modo_acesso]}</span></div></div>
    {renaming && <Modal title="Renomear sessão" subtitle="Escolha um nome para identificar esta conversa." close={() => setRenaming(false)}><RenameSessionForm session={session} close={() => setRenaming(false)} fail={fail} /></Modal>}
    {axon.review && axon.preview && <AxonReview preview={axon.preview} close={axon.close} send={() => void send(undefined, axon.preview!.contexto_id)} sending={sending} simulated={session.agente_id === 'simulado'} />}
    <div className="pane-footer"><button onClick={() => { setTechnical(!technical); setWorkspaceOpen(false); if (!technical) void refreshGit(); }} className={technical ? 'selected' : ''}><GitBranch size={13} /> Alterações Git</button>{session.agente_id !== 'simulado' && <button className={workspaceOpen ? 'selected' : ''} onClick={() => { setWorkspaceOpen(!workspaceOpen); setTechnical(false); }}><GitBranch size={13} />Ambiente e integrações{session.ambiente?.modo === 'isolado' ? ' · Isolado' : ''}</button>}<span>{session.sessao_externa_id ? 'Retomada nativa disponível' : session.agente_id === 'simulado' ? 'Processo simulado' : 'Nova sessão nativa'}</span>{!running && !closed && <button className="end-session" onClick={() => api.encerrar(session.sessao_id).catch(fail)}>Encerrar sessão</button>}</div>
  </section>;
}

function RenameSessionForm({ session, close, fail }: { session: Session; close: () => void; fail: (error: unknown) => void }) {
  const [name, setName] = useState(session.nome);
  const [saving, setSaving] = useState(false);
  const submit = async (event: FormEvent) => {
    event.preventDefault(); if (!name.trim() || saving) return;
    setSaving(true);
    try { await api.renomearSessao(session.sessao_id, name.trim()); close(); }
    catch (cause) { fail(cause); } finally { setSaving(false); }
  };
  return <form onSubmit={submit}><label>Nome da sessão<input autoFocus required maxLength={100} value={name} disabled={saving} onFocus={e => e.currentTarget.select()} onChange={e => setName(e.target.value)} /></label><div className="rename-actions"><button type="button" className="text-button" disabled={saving} onClick={close}>Cancelar</button><button className="primary-button" disabled={saving || !name.trim()}>{saving ? <LoaderCircle size={16} className="spin" /> : <Check size={16} />} Salvar nome</button></div></form>;
}

function SidebarResizer({ width, change }: { width: number; change: (value: number) => void }) {
  const drag = useRef<{ x: number; width: number } | null>(null);
  const resize = (value: number) => change(Math.max(220, Math.min(400, Math.round(value))));
  return <div className="sidebar-resizer" role="separator" aria-label="Largura da lista de projetos" aria-orientation="vertical" aria-valuemin={220} aria-valuemax={400} aria-valuenow={width} tabIndex={0} onKeyDown={event => { if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') { event.preventDefault(); resize(width + (event.key === 'ArrowRight' ? 20 : -20)); } }} onPointerDown={event => { event.currentTarget.setPointerCapture(event.pointerId); drag.current = { x: event.clientX, width }; }} onPointerMove={event => { if (drag.current) resize(drag.current.width + event.clientX - drag.current.x); }} onPointerUp={() => { drag.current = null; }} onPointerCancel={() => { drag.current = null; }} />;
}
