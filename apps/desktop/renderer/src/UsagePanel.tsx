import { useEffect, useState } from 'react';
import { BarChart3, ChevronRight, LoaderCircle, Save } from 'lucide-react';
import type { AgentId, Project, UsageReport } from '../../../../packages/contracts';
import { budgetMonthStart } from '../../../../packages/core/usage';

const number = (value: number) => value.toLocaleString('pt-BR');
const compact = (value: number) => new Intl.NumberFormat('pt-BR', { notation: 'compact', maximumFractionDigits: 1 }).format(value);
const dollars = (value: number) => new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'USD', maximumFractionDigits: 4 }).format(value);

export function SessionUsage({ sessionId, revision, open }: { sessionId: string; revision: number; open: () => void }) {
  const [usage, setUsage] = useState<UsageReport | null>(null);
  useEffect(() => {
    let disposed = false;
    window.octopus.consultarUso({ sessao_id: sessionId }).then(value => { if (!disposed) setUsage(value); }).catch(() => { if (!disposed) setUsage(null); });
    return () => { disposed = true; };
  }, [sessionId, revision]);
  return <button type="button" className="composer-chip usage-chip" aria-label="Ver consumo de tokens da sessão" title={usage?.medidas ? `${number(usage.totais.total)} tokens registrados nesta sessão${usage.parciais ? ' · inclui medição parcial' : ''}` : 'O consumo aparece quando a ferramenta informa tokens.'} onClick={open}><BarChart3 size={15} /><span>{usage?.medidas ? `${compact(usage.totais.total)} tokens` : 'Consumo'}</span></button>;
}

export function UsagePanel({ projects, revision, initialSession, openSession, fail }: {
  projects: Project[]; revision: number; initialSession?: string; openSession: (id: string) => void; fail: (error: unknown) => void;
}) {
  const [period, setPeriod] = useState('mes'); const [project, setProject] = useState(''); const [agent, setAgent] = useState('');
  const [session, setSession] = useState(initialSession ?? ''); const [report, setReport] = useState<UsageReport | null>(null);
  const [loading, setLoading] = useState(true); const [limit, setLimit] = useState(''); const [blocking, setBlocking] = useState(false);
  const [saving, setSaving] = useState(false); const [saved, setSaved] = useState(false);
  useEffect(() => {
    let disposed = false; setLoading(true);
    const start = period === 'mes' ? budgetMonthStart() : period === 'tudo' ? undefined : new Date(Date.now() - Number(period) * 86400000).toISOString();
    window.octopus.consultarUso({ inicio: start, fim: new Date().toISOString(), projeto_id: project || undefined, agente_id: agent as AgentId || undefined, sessao_id: session || undefined })
      .then(value => { if (!disposed) { setReport(value); setLoading(false); } }).catch(cause => { if (!disposed) { setLoading(false); fail(cause); } });
    return () => { disposed = true; };
  }, [period, project, agent, session, revision]);
  useEffect(() => { if (report) { setLimit(report.orcamento.limite_mensal?.toString() ?? ''); setBlocking(report.orcamento.bloquear); } }, [report?.orcamento.limite_mensal, report?.orcamento.bloquear]);
  const budget = report?.orcamento.limite_mensal; const ratio = budget ? Math.min(100, (report?.tokens_mes ?? 0) / budget * 100) : 0;
  return <div className="usage-content">
    <p className="drawer-intro">Acompanhe o consumo registrado pelo Octopus e defina um limite para novos envios.</p>
    <div className="usage-filters"><label>Período<select aria-label="Período do consumo" value={period} onChange={e => setPeriod(e.target.value)}><option value="mes">Este mês</option><option value="7">Últimos 7 dias</option><option value="30">Últimos 30 dias</option><option value="tudo">Todo o histórico</option></select></label><label>Projeto<select aria-label="Projeto do consumo" value={project} onChange={e => { setProject(e.target.value); setSession(''); }}><option value="">Todos os projetos</option>{(report?.projetos ?? projects).map(p => <option key={p.projeto_id} value={p.projeto_id}>{p.nome}</option>)}</select></label><label>Agente<select aria-label="Agente do consumo" value={agent} onChange={e => setAgent(e.target.value)}><option value="">Todos os agentes</option><option value="claude">Claude Code</option><option value="codex">Codex</option></select></label></div>
    {session && <div className="usage-scope"><span>Filtrando esta sessão</span><button type="button" className="text-button" onClick={() => setSession('')}>Ver todas as sessões</button></div>}
    {loading && <div className="usage-loading" role="status"><LoaderCircle className="spin" size={16} /> Atualizando consumo…</div>}
    {report && <>
      <div className="usage-metrics"><div className="usage-metric featured"><span>Tokens registrados</span><strong>{report.medidas ? number(report.totais.total) : '—'}</strong><small>{report.medidas} {report.medidas === 1 ? 'execução medida' : 'execuções medidas'}</small></div><div className="usage-metric"><span>Entrada</span><strong>{report.medidas ? number(report.totais.entrada) : '—'}</strong><small>Inclui tokens em cache</small></div><div className="usage-metric"><span>Saída</span><strong>{report.medidas ? number(report.totais.saida) : '—'}</strong><small>{report.totais.raciocinio ? `${number(report.totais.raciocinio)} de raciocínio informado` : 'Inclui raciocínio quando informado'}</small></div><div className="usage-metric"><span>Cache · leitura / escrita</span><strong className="cache-value">{number(report.totais.cache_leitura)} <span>/</span> {number(report.totais.cache_escrita)}</strong><small>Já contabilizados na entrada</small></div></div>
      <div className="usage-cost"><span>Estimativa de custo informada pela ferramenta</span><strong>{report.totais.custo_usd === null ? 'Não informada' : dollars(report.totais.custo_usd)}</strong>{report.custos_informados > 0 && <small>{report.custos_informados} de {report.medidas} execuções medidas com estimativa. Valores em USD, sem representar a cobrança da sua assinatura.</small>}</div>
      {(report.sem_medicao > 0 || report.parciais > 0) && <p className="usage-note">{report.sem_medicao > 0 && `${report.sem_medicao} execução(ões) sem medição disponível. `}{report.parciais > 0 && `${report.parciais} medição(ões) parciais. `}Esses totais podem não representar todo o consumo. O histórico anterior à medição não é estimado.</p>}
      <section className="budget-section" aria-label="Orçamento mensal"><div className="section-heading"><h3>Limite mensal</h3><span>Todo o workspace · São Paulo</span></div><p><strong>{number(report.tokens_mes)}</strong> tokens registrados neste mês{budget ? ` de ${number(budget)}` : ' · sem limite definido'}</p><progress aria-label="Consumo do limite mensal" max={100} value={ratio} className={ratio >= 100 ? 'reached' : ''} />
        <form onSubmit={async event => { event.preventDefault(); setSaving(true); setSaved(false); try { const value = await window.octopus.salvarOrcamento({ limite_mensal: limit.trim() ? Number(limit) : null, bloquear: Boolean(limit.trim()) && blocking }); setReport(old => old && ({ ...old, orcamento: value })); setSaved(true); } catch (cause) { fail(cause); } finally { setSaving(false); } }}>
          <label>Tokens por mês<input aria-label="Limite mensal de tokens" type="number" min={1} max={1_000_000_000_000} step={1} value={limit} placeholder="Sem limite" onChange={e => { setLimit(e.target.value); setSaved(false); }} /></label><label className="checkbox-row"><input type="checkbox" checked={blocking} disabled={!limit.trim()} onChange={e => { setBlocking(e.target.checked); setSaved(false); }} />Bloquear novos envios ao atingir o limite</label><p className="usage-note">Tarefas já iniciadas continuam e podem ultrapassar o limite. A regra considera somente tokens medidos no Octopus; não altera a cota do provedor.</p><button type="submit" className="primary-button" disabled={saving}>{saving ? <LoaderCircle size={15} className="spin" /> : <Save size={15} />}{saved ? 'Limite salvo' : 'Salvar limite'}</button>
        </form>
      </section>
      <section className="usage-history"><div className="section-heading"><h3>Execuções recentes</h3><span>Até 200 resultados</span></div>{report.registros.length ? <div className="usage-table"><table><thead><tr><th>Sessão / modelo</th><th>Quando</th><th>Tokens</th></tr></thead><tbody>{report.registros.map(row => <tr key={row.execucao_id}><td><button type="button" onClick={() => openSession(row.sessao_id)}><strong>{row.sessao}</strong><ChevronRight size={13} /><small>{row.projeto} · {row.modelo ?? (row.agente_id === 'claude' ? 'Claude Code' : 'Codex')}</small></button></td><td>{new Date(row.inicio_timestamp).toLocaleDateString('pt-BR')}<small>{new Date(row.inicio_timestamp).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}</small></td><td>{row.uso ? number(row.uso.total) : 'Não informado'}{row.uso?.parcial && <small>Parcial</small>}</td></tr>)}</tbody></table></div> : <div className="usage-empty"><BarChart3 size={28} /><strong>Nenhuma execução neste período</strong><p>O consumo aparece nas próximas tarefas de Claude e Codex quando a ferramenta informar os tokens.</p></div>}</section>
    </>}
  </div>;
}
