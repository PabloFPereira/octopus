import { useEffect, useRef, useState } from 'react';
import { Check, ChevronDown, Database, LoaderCircle, RefreshCw, Send, ShieldCheck, X } from 'lucide-react';
import type { AxonPreview, AxonStatus, Session } from '../../../../packages/contracts';
import { ComposerPopover } from './ComposerPopover';

export function useAxon(session: Session, fail: (error: unknown) => void) {
  const [status, setStatus] = useState<AxonStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [indexing, setIndexing] = useState(false);
  const [preview, setPreview] = useState<AxonPreview | null>(null);
  const [review, setReview] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [enabled, setEnabled] = useState(Boolean(session.axon_ativo));
  const [decisions, setDecisions] = useState(Boolean(session.axon_decisoes));
  const [automatic, setAutomatic] = useState(session.axon_automatico !== 0);
  useEffect(() => { setEnabled(Boolean(session.axon_ativo)); setDecisions(Boolean(session.axon_decisoes)); setAutomatic(session.axon_automatico !== 0); }, [session.axon_ativo, session.axon_decisoes, session.axon_automatico]);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    window.octopus.axonStatus(session.sessao_id).then(value => { if (mounted.current) setStatus(value); }).catch(cause => {
      if (mounted.current) setStatus({ instalado: false, versao: null, indexado: false, arquivos: 0, simbolos: 0, decisoes: 0, ultima_indexacao: null, aviso: (cause instanceof Error ? cause.message : String(cause)).replace(/^Error invoking remote method '[^']+': (?:Error: )?/, '') });
    });
    return () => { mounted.current = false; };
  }, [session.sessao_id, session.caminho_execucao]);
  const configure = async (enabled: boolean, decisions = Boolean(session.axon_decisoes), auto = automatic) => {
    setBusy(true); setEnabled(enabled); setDecisions(decisions); setAutomatic(auto);
    try { const updated = await window.octopus.axonConfigurar(session.sessao_id, enabled, decisions, auto); setEnabled(Boolean(updated.axon_ativo)); setDecisions(Boolean(updated.axon_decisoes)); setAutomatic(updated.axon_automatico !== 0); setPreview(null); if (enabled) setExpanded(true); }
    catch (error) { setEnabled(Boolean(session.axon_ativo)); setDecisions(Boolean(session.axon_decisoes)); setAutomatic(session.axon_automatico !== 0); fail(error); }
    finally { setBusy(false); }
  };
  const update = async () => {
    setIndexing(true); setPreview(null);
    try { setStatus(await window.octopus.axonIndexar(session.sessao_id)); }
    catch (error) { fail(error); }
    finally { setIndexing(false); }
  };
  const prepare = async (prompt: string) => {
    if (!prompt.trim()) return;
    setBusy(true); setPreview(null);
    try {
      const value = await window.octopus.axonPreparar(session.sessao_id, prompt);
      if (mounted.current) { setPreview(value); setReview(true); }
    } catch (error) { fail(error); }
    finally { if (mounted.current) setBusy(false); }
  };
  return { status, busy, indexing, preview, review, expanded, enabled, decisions, automatic, setExpanded, configure, update, prepare,
    clear: () => { setPreview(null); setReview(false); }, close: () => setReview(false) };
}

export function AxonControls({ session, axon, prompt, disabled }: {
  session: Session; axon: ReturnType<typeof useAxon>; prompt: string; disabled: boolean;
}) {
  const blocked = disabled || axon.busy || axon.indexing;
  return <ComposerPopover label="Configurar contexto Axon" title="Contexto Axon" active={Boolean(session.axon_ativo)} trigger={<><Database size={15} /><strong>Axon</strong><span className="chip-detail">{session.axon_ativo ? 'Ativado' : 'Desativado'}</span><ChevronDown size={13} /></>}>
    {() => <div className="axon-options">
      {axon.status ? <>
        <div className="axon-index-status"><span>{axon.status.indexado ? <><Check size={12} /> {axon.status.arquivos} {axon.status.arquivos === 1 ? 'arquivo' : 'arquivos'} · {axon.status.simbolos} {axon.status.simbolos === 1 ? 'símbolo' : 'símbolos'} · {axon.status.decisoes} {axon.status.decisoes === 1 ? 'decisão ativa' : 'decisões ativas'}</> : axon.status.instalado ? 'Sem índice próprio nesta pasta' : 'Axon indisponível'}</span>
          {axon.status.instalado && <button className="text-button" type="button" disabled={blocked} onClick={axon.update}>{axon.indexing ? <LoaderCircle size={12} className="spin" /> : <RefreshCw size={12} />}{axon.indexing ? 'Indexando…' : axon.status.indexado ? 'Atualizar índice' : 'Criar índice'}</button>}
        </div>
        {axon.status.aviso && <p className="axon-warning">{axon.status.aviso}</p>}
        <label><input type="checkbox" checked={axon.enabled} disabled={blocked || !axon.status.indexado} onChange={e => axon.configure(e.target.checked)} />Usar Axon nesta sessão</label>
        <label><input type="checkbox" checked={axon.decisions} disabled={blocked || !session.axon_ativo} onChange={e => axon.configure(true, e.target.checked)} />Incluir decisões anteriores deste projeto</label>
        <label><input type="checkbox" checked={axon.automatic} disabled={blocked || !session.axon_ativo} onChange={e => axon.configure(true, axon.decisions, e.target.checked)} />Usar automaticamente ao enviar</label>
        {Boolean(session.axon_ativo) && <div className="axon-review-hint"><ShieldCheck size={12} /><span>{axon.automatic ? 'O contexto deste projeto será consultado e enviado ao agente. Ele também pode buscar símbolos durante a tarefa.' : 'Você revisa o contexto antes de cada envio.'}</span><button className="text-button" type="button" disabled={blocked || !prompt.trim()} onClick={() => axon.prepare(prompt)}>Prévia do contexto</button></div>}
      </> : <p className="axon-loading"><LoaderCircle size={12} className="spin" /> Verificando Axon local…</p>}
    </div>}
  </ComposerPopover>;
}

export function AxonReview({ preview, close, send, sending, simulated }: {
  preview: AxonPreview; close: () => void; send: () => void; sending: boolean; simulated: boolean;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => { element?.close(); };
  }, []);
  return <dialog className="axon-dialog" ref={dialog} aria-labelledby="axon-review-title" onCancel={e => { e.preventDefault(); if (!sending) close(); }}>
    <div className="axon-dialog-heading"><div className="modal-symbol"><Database size={23} /></div><button className="icon-button" aria-label="Fechar prévia Axon" disabled={sending} onClick={close}><X size={18} /></button></div>
    <h2 id="axon-review-title">Revisar contexto Axon</h2>
    <p className="modal-subtitle">{simulated ? 'Teste local: o agente simulado não envia dados a provedores.' : 'Os trechos aprovados abaixo serão enviados ao provedor junto com sua mensagem.'}</p>
    <div className="axon-preview-metrics"><span><b>{preview.fontes.length}</b> {preview.fontes.length === 1 ? 'símbolo' : 'símbolos'}</span><span><b>{preview.decisoes.length}</b> {preview.decisoes.length === 1 ? 'decisão' : 'decisões'}</span><span><b>{preview.caracteres.toLocaleString('pt-BR')}</b> caracteres</span></div>
    <div className="axon-preview-body">
      {preview.avisos.map((warning, i) => <p className="axon-warning" key={i}>{warning}</p>)}
      {preview.fontes.map((source, i) => <details className="axon-source" key={`${source.caminho}:${source.linha}`} open={i === 0}><summary><span>{source.nome}</span><code>{source.caminho}:{source.linha}</code></summary><pre>{source.codigo}</pre>{source.chamadores.length > 0 && <small>Chamadores: {source.chamadores.join(', ')}</small>}</details>)}
      {preview.decisoes.map(decision => <div className="axon-decision" key={decision.id}><strong>{decision.titulo}</strong><p>{decision.decisao}</p><small>{decision.motivo}</small></div>)}
      {preview.texto && <details className="axon-exact-text"><summary>Texto exato que será anexado</summary><pre>{preview.texto}</pre></details>}
    </div>
    <p className="axon-budget-note">Limite de 12.000 caracteres. Este número não é uma contagem de tokens nem uma estimativa de economia.</p>
    <div className="axon-dialog-actions"><button className="secondary-button" disabled={sending} onClick={close}>Voltar à mensagem</button><button className="primary-button" disabled={sending} onClick={send}>{sending ? <LoaderCircle size={14} className="spin" /> : <Send size={14} />}{preview.texto ? 'Enviar com contexto Axon' : 'Enviar sem contexto adicional'}</button></div>
  </dialog>;
}
