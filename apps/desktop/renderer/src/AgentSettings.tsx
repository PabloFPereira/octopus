import { useEffect, useState } from 'react';
import { ChevronDown, Cpu, LoaderCircle, Save, ShieldCheck } from 'lucide-react';
import type { AgentId, AgentSettings as Settings, ModelCatalog, Session } from '../../../../packages/contracts';
import { ComposerPopover } from './ComposerPopover';

const effortNames: Record<string, string> = { padrao: 'Padrão da ferramenta', none: 'Sem raciocínio adicional', minimal: 'Mínimo', low: 'Baixo', medium: 'Médio', high: 'Alto', xhigh: 'Muito alto', max: 'Máximo', ultra: 'Ultra' };
export const modeNames = { leitura: 'Somente leitura', aprovacao: 'Pedir aprovação', direto: 'Executar direto' };
export const defaultSettings: Settings = { modelo: '', esforco: 'padrao', modo_acesso: 'direto' };

export function AgentFields({ agent, value, change, disabled }: { agent: AgentId; value: Settings; change: (settings: Settings) => void; disabled?: boolean }) {
  const [catalog, setCatalog] = useState<ModelCatalog>({ modelos: [], aviso: null });
  const [loading, setLoading] = useState(false); const [custom, setCustom] = useState(false);
  useEffect(() => {
    let disposed = false;
    setLoading(true); setCustom(false); setCatalog({ modelos: [], aviso: null });
    window.octopus.modelos(agent).then(result => { if (!disposed) { setCatalog(result); setLoading(false); } })
      .catch(error => { if (!disposed) { setLoading(false); setCatalog({ modelos: [], aviso: String(error) }); } });
    return () => { disposed = true; };
  }, [agent]);
  if (agent === 'simulado') return <p className="agent-note">O agente simulado não utiliza modelo de IA.</p>;
  const selected = catalog.modelos.find(model => model.id === value.modelo);
  const efforts = selected ? selected.esforcos : agent === 'claude' ? ['low', 'medium', 'high', 'xhigh', 'max'] : ['minimal', 'low', 'medium', 'high', 'xhigh'];
  const unknown = Boolean(value.modelo) && !selected;
  const chooseModel = (model: string) => {
    const row = catalog.modelos.find(item => item.id === model);
    change({ ...value, modelo: model, esforco: row && !row.esforcos.includes(value.esforco) ? 'padrao' : value.esforco });
  };
  return <div className="agent-fields">
    {agent === 'claude' && <div className="agent-presets" aria-label="Perfis de modelo">{[{ alias: 'haiku', label: 'Rápido · Haiku', effort: 'low' }, { alias: 'sonnet', label: 'Equilibrado · Sonnet', effort: 'low' }, { alias: 'opus', label: 'Profundo · Opus', effort: 'high' }].map(profile => <button key={profile.alias} type="button" disabled={disabled} onClick={() => { const model = catalog.modelos.find(row => `${row.id} ${row.nome}`.toLowerCase().includes(profile.alias)); setCustom(!model); change({ ...value, modelo: model?.id || profile.alias, esforco: model?.esforcos.includes(profile.effort) ? profile.effort as Settings['esforco'] : 'padrao' }); }}>{profile.label}</button>)}</div>}
    <div className="agent-fields-grid"><label>Modelo<select aria-label="Modelo do agente" value={custom || unknown ? '__custom__' : value.modelo} disabled={disabled} onChange={e => {
      if (e.target.value === '__custom__') { setCustom(true); return; } setCustom(false); chooseModel(e.target.value);
    }}><option value="">Padrão da ferramenta</option>{catalog.modelos.filter(model => model.id).map(model => <option value={model.id} key={model.id}>{model.nome}</option>)}<option value="__custom__">Identificador personalizado…</option></select></label>
      <label>Esforço<select aria-label="Esforço do agente" value={value.esforco} disabled={disabled || !efforts.length} onChange={e => change({ ...value, esforco: e.target.value as Settings['esforco'] })}><option value="padrao">Padrão da ferramenta</option>{efforts.map(level => <option value={level} key={level}>{effortNames[level] ?? level}</option>)}</select></label></div>
    {(custom || unknown) && <label>Identificador do modelo<input aria-label="Identificador do modelo" value={value.modelo} disabled={disabled} placeholder="Ex.: haiku, sonnet ou um identificador completo" onChange={e => change({ ...value, modelo: e.target.value })} /></label>}
    {loading && <p className="agent-note"><LoaderCircle size={12} className="spin" /> Consultando modelos da ferramenta instalada…</p>}
    {!loading && agent === 'claude' && <p className="agent-note">Haiku para tarefas simples; Sonnet para uso geral; Opus para tarefas complexas. Disponibilidade e consumo dependem da sua conta.</p>}
    {!loading && selected && !efforts.length && <p className="agent-note">Este modelo não informa suporte à seleção de esforço.</p>}
    {catalog.aviso && <p className="agent-note warning">Catálogo indisponível. Você pode informar um modelo pelo identificador. {catalog.aviso}</p>}
    <label>Execução e aprovação<select aria-label="Política de aprovação" value={value.modo_acesso} disabled={disabled} onChange={e => change({ ...value, modo_acesso: e.target.value as Settings['modo_acesso'] })}><option value="leitura">Somente leitura — analisar sem editar</option><option value="aprovacao">Pedir aprovação — revisar operações sensíveis</option><option value="direto">Executar direto — permitir edições e comandos</option></select></label>
    <p className={`agent-note ${value.modo_acesso === 'direto' ? 'warning' : ''}`}><ShieldCheck size={12} />{agent === 'claude' ? value.modo_acesso === 'leitura' ? 'Claude usará apenas leitura e busca.' : value.modo_acesso === 'direto' ? 'Claude executará ferramentas e comandos sem aprovação, com as permissões da sua conta no computador. Não há sandbox do sistema operacional.' : 'Claude pode editar e executar comandos com as aprovações desta sessão.' : value.modo_acesso === 'leitura' ? 'Codex usará sandbox de leitura.' : 'Codex executará comandos e edições na sandbox do projeto. O modo direto permite rede e não pede aprovação; operações fora da política são recusadas.'}</p>
  </div>;
}

export function AgentSettings({ session, disabled, fail }: { session: Session; disabled: boolean; fail: (error: unknown) => void }) {
  const [busy, setBusy] = useState(false);
  const [draft, setDraft] = useState<Settings>({ modelo: session.modelo, esforco: session.esforco, modo_acesso: session.modo_acesso });
  useEffect(() => { setDraft({ modelo: session.modelo, esforco: session.esforco, modo_acesso: session.modo_acesso }); }, [session.modelo, session.esforco, session.modo_acesso]);
  if (session.agente_id === 'simulado') return null;
  return <ComposerPopover label="Configurar agente" title="Modelo e execução" trigger={<><Cpu size={15} /><strong>{session.modelo || 'Modelo padrão'}</strong><span className="chip-detail">{session.esforco === 'padrao' ? modeNames[session.modo_acesso] : `${effortNames[session.esforco]} · ${modeNames[session.modo_acesso]}`}</span><ChevronDown size={13} /></>}>
    {close => <div className="agent-settings-body"><p className="agent-note">Último modelo informado: <strong>{session.modelo_efetivo ?? 'aguardando uma execução'}</strong></p><AgentFields agent={session.agente_id} value={draft} change={setDraft} disabled={disabled || busy} /><button type="button" className="primary-button agent-save" disabled={disabled || busy} onClick={async () => { setBusy(true); try { await window.octopus.configurarAgente(session.sessao_id, draft); close(); } catch (error) { fail(error); } finally { setBusy(false); } }}>{busy ? <LoaderCircle size={14} className="spin" /> : <Save size={14} />}Salvar configuração</button></div>}
  </ComposerPopover>;
}
