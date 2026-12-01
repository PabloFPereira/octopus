import { useEffect, useRef, useState } from 'react';
import { GitBranch, GitMerge, LoaderCircle, RefreshCw, ShieldCheck, X } from 'lucide-react';
import type { Session, WorkspaceReport, IntegrationJob, ConflictFile } from '../../../../packages/contracts';

const api = window.octopus;
const done = (job: IntegrationJob) => ['integrada','cancelada'].includes(job.estado);
const labels: Record<IntegrationJob['estado'],string> = { aguardando: 'Na fila', preparando: 'Combinando alterações', conflito: 'Precisa de resolução', validando: 'Executando validações', revisao: 'Pronta para revisão', integrando: 'Aplicando no destino', integrada: 'Integrada', falhou: 'Validação ou preparação falhou', cancelada: 'Cancelada', interrompida: 'Interrompida' };

export function useWorkspace(session: Session) {
  const [report,setReport] = useState<WorkspaceReport | null>(null);
  const [error,setError] = useState('');
  const mounted = useRef(true); const request = useRef(0);
  const refresh = async () => {
    const revision = ++request.current;
    try { const value = await api.ambiente(session.sessao_id); if (mounted.current && revision === request.current) { setReport(value); setError(''); } }
    catch (cause) { if (mounted.current && revision === request.current) setError(String(cause)); }
  };
  useEffect(() => {
    mounted.current = true; void refresh();
    const stop = api.escutar(event => { if (event.tipo === 'integracao' || (event.tipo === 'estado' && event.sessao.sessao_id === session.sessao_id)) void refresh(); });
    return () => { mounted.current = false; ++request.current; stop(); };
  },[session.sessao_id,session.caminho_execucao]);
  return { report,error,refresh,blocked: Boolean(report?.integracoes.some(job => job.sessao_id === session.sessao_id && !done(job))) };
}

export function WorkspacePanel({ session, workspace, close, fail, running }: { session: Session; workspace: ReturnType<typeof useWorkspace>; close: () => void; fail: (cause: unknown) => void; running: boolean }) {
  const { report,error,refresh,blocked } = workspace;
  const [commands,setCommands] = useState(''); const [busy,setBusy] = useState(false);
  useEffect(() => { setCommands(report?.comandos.join('\n') ?? ''); },[report?.comandos.join('\n')]);
  const perform = async (action: () => Promise<unknown>) => { setBusy(true); try { await action(); await refresh(); } catch (cause) { fail(cause); } finally { setBusy(false); } };
  const lines = () => commands.split('\n').map(value => value.trim()).filter(Boolean);
  const environment = report?.ambiente;
  return <section className="workspace-panel" aria-label="Ambiente e integrações">
    <div className="technical-heading"><GitBranch size={15} /><strong>Ambiente e integrações</strong><button className="text-button" disabled={busy} onClick={() => void refresh()}><RefreshCw size={12} />Atualizar</button><button className="icon-button" aria-label="Fechar ambiente e integrações" onClick={close}><X size={15} /></button></div>
    <div className="workspace-content">
      {error && <p className="workspace-warning">{error}</p>}
      {!report ? <p><LoaderCircle size={13} className="spin" /> Consultando ambiente…</p> : <>
        <div className="workspace-summary"><ShieldCheck size={16} /><div><strong>{environment?.modo === 'isolado' ? 'Sessão isolada' : environment?.modo === 'compartilhado' ? 'Pasta compartilhada · execução exclusiva' : 'Isolamento automático antes de executar'}</strong><p>{environment?.modo === 'isolado' ? `${environment.branch} → ${environment.branch_destino}` : environment?.motivo ?? 'Projetos Git recebem uma branch e uma pasta próprias. Alterações locais do projeto precisam estar organizadas antes da preparação.'}</p>{environment && <code>{session.caminho_execucao}</code>}</div>
          {environment?.modo !== 'isolado' && <button className="secondary-button" disabled={busy || running || blocked || session.agente_id === 'simulado'} onClick={() => void perform(() => api.prepararAmbiente(session.sessao_id))}>{busy ? 'Preparando…' : environment ? 'Verificar Git novamente' : 'Preparar ambiente'}</button>}
        </div>
        {session.agente_id !== 'simulado' && <div className="integration-configuration"><label>Comandos de validação<textarea aria-label="Comandos de validação da integração" rows={2} maxLength={16000} value={commands} onChange={event => setCommands(event.target.value)} placeholder={'npm ci\nnpm test'} disabled={busy} /></label><p>Um comando por linha, executado na pasta candidata. Inclua a instalação de dependências quando necessária. Uma falha impede a integração.</p><div className="integration-actions"><button className="text-button" disabled={busy} onClick={() => void perform(() => api.configurarIntegracao(session.sessao_id,lines()))}>Salvar validações</button><button className="primary-button" disabled={busy || running || blocked || environment?.modo !== 'isolado' || session.modo_acesso === 'leitura' || !lines().length} onClick={() => void perform(async () => { await api.configurarIntegracao(session.sessao_id,lines()); await api.enfileirarIntegracao(session.sessao_id); })}><GitMerge size={14} />Preparar integração</button></div><small>A preparação cria um commit local com os arquivos não ignorados da sessão. Revise “Alterações Git” e o .gitignore antes de continuar. O destino só muda após sua revisão.</small></div>}
        {blocked && <p className="workspace-warning">Esta sessão está reservada pela fila. Conclua ou cancele a integração para voltar a conversar com o agente.</p>}
        <div className="integration-queue"><h4>Fila do repositório</h4>{!report.integracoes.length && <p>Nenhuma integração preparada.</p>}{report.integracoes.map(job => <IntegrationCard key={job.integracao_id} job={job} own={job.sessao_id === session.sessao_id} first={report.integracoes.find(value => !done(value))?.integracao_id === job.integracao_id} perform={perform} busy={busy} />)}</div>
      </>}
    </div>
  </section>;
}

function IntegrationCard({ job,own,first,perform,busy }: { job: IntegrationJob; own: boolean; first: boolean; perform: (action: () => Promise<unknown>) => Promise<void>; busy: boolean }) {
  const [open,setOpen] = useState(false);
  return <details className={`integration-card ${job.estado}`} open={open} onToggle={event => setOpen(event.currentTarget.open)}><summary><span className="integration-state">{labels[job.estado]}</span><span>{own ? 'Esta sessão' : job.branch_origem.slice(0,20)} → {job.branch_destino}</span></summary>{open && <div className="integration-body">
    {job.erro && <p className="workspace-warning">{job.erro}</p>}
    {job.caminho_candidato && <p className="candidate-path">Ambiente de revisão: <code>{job.caminho_candidato}</code></p>}
    {job.destino_sha && <small>Destino {job.destino_sha.slice(0,10)} · Sessão {job.origem_sha.slice(0,10)}{job.candidato_sha ? ` · Candidato ${job.candidato_sha.slice(0,10)}` : ''}</small>}
    <details><summary>Validações e saída</summary><pre>{job.comandos.join('\n')}{'\n\n'}{job.logs || 'Aguardando execução.'}</pre></details>
    {!!job.arquivos.length && <details><summary>Revisar alterações · {job.arquivos.length} arquivo(s)</summary><pre>{job.arquivos.join('\n')}</pre><pre>{job.diff || 'Nenhuma diferença textual.'}</pre></details>}
    {job.estado === 'conflito' && <ConflictEditor job={job} perform={perform} busy={busy || !first} />}
    <div className="integration-actions">
      {job.estado === 'revisao' && <button className="primary-button" disabled={busy || !first} onClick={() => void perform(() => api.aprovarIntegracao(job.integracao_id))}><GitMerge size={14} />Integrar em {job.branch_destino}</button>}
      {first && ['falhou','interrompida','revisao','conflito'].includes(job.estado) && <button className="secondary-button" disabled={busy} onClick={() => void perform(() => api.repetirIntegracao(job.integracao_id))}>{job.estado === 'interrompida' ? 'Retomar validação' : 'Reconstruir e validar'}</button>}
      {!done(job) && <button className="text-button" disabled={busy || job.estado === 'integrando'} onClick={() => void perform(() => api.cancelarIntegracao(job.integracao_id))}>Cancelar integração</button>}
    </div>
  </div>}</details>;
}

function ConflictEditor({ job,perform,busy }: { job: IntegrationJob; perform: (action: () => Promise<unknown>) => Promise<void>; busy: boolean }) {
  const [file,setFile] = useState<ConflictFile | null>(null); const [text,setText] = useState(''); const [loading,setLoading] = useState(false);
  const revision = useRef(0);
  useEffect(() => { if (file && !job.conflitos.includes(file.caminho)) { setFile(null); setText(''); } },[job.conflitos.join('\n')]);
  const select = async (name: string) => {
    const current = ++revision.current; setLoading(true);
    try { await perform(async () => { const value = await api.conflitoIntegracao(job.integracao_id,name); if (current === revision.current) { setFile(value); setText(value.conteudo ?? ''); } }); } finally { if (current === revision.current) setLoading(false); }
  };
  return <div className="conflict-editor"><strong>Resolver conflitos</strong><p>As combinações sem conflito já foram feitas pelo Git. Escolha o conteúdo dos arquivos abaixo e execute os testes novamente.</p><div className="conflict-files">{job.conflitos.map(name => <button className={file?.caminho === name ? 'selected text-button' : 'text-button'} key={name} disabled={busy || loading} onClick={() => void select(name)}>{name}</button>)}</div>
    {file && <div><code>{file.caminho}</code>{file.binario ? <p>Arquivo binário, removido ou grande. Escolha uma das versões ou resolva diretamente no ambiente de revisão.</p> : <textarea aria-label={`Resolução de ${file.caminho}`} rows={9} maxLength={512000} value={text} disabled={busy} onChange={event => setText(event.target.value)} spellCheck={false} />}<div className="integration-actions"><button className="secondary-button" disabled={busy} onClick={() => void perform(() => api.resolverIntegracao(job.integracao_id,file.caminho,'destino'))}>Usar versão do destino</button><button className="secondary-button" disabled={busy} onClick={() => void perform(() => api.resolverIntegracao(job.integracao_id,file.caminho,'sessao'))}>Usar versão da sessão</button>{!file.binario && <button className="primary-button" disabled={busy} onClick={() => void perform(() => api.resolverIntegracao(job.integracao_id,file.caminho,'manual',text))}>Salvar resolução</button>}</div></div>}
    <button className="primary-button" disabled={busy} onClick={() => void perform(() => api.validarResolucao(job.integracao_id))}>{job.conflitos.length ? 'Verificar resolução externa' : 'Validar resolução'}</button>
  </div>;
}
