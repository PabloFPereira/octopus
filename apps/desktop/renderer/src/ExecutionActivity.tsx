import { useEffect, useState } from 'react';
import { Check, ChevronDown, CircleX, Clock, Database, FileCode, LoaderCircle, Search, Terminal } from 'lucide-react';
import type { ExecutionActivity as Entry } from '../../../../packages/contracts';

export function useActivities(sessionId: string) {
  const [entries, setEntries] = useState<Entry[]>([]);
  useEffect(() => {
    let disposed = false; const live = new Map<string, Entry>();
    const key = (row: Entry) => `${row.execucao_id}:${row.id}`;
    const unsubscribe = window.octopus.escutar(event => {
      if (event.tipo !== 'atividade' || event.atividade.sessao_id !== sessionId) return;
      const value = event.atividade; live.set(key(value), value);
      setEntries(old => { const map = new Map(old.map(row => [key(row), row])); map.set(key(value), value); return [...map.values()].slice(-1000); });
    });
    setEntries([]);
    window.octopus.atividades(sessionId).then(rows => {
      if (disposed) return;
      const map = new Map(rows.map(row => [key(row), row])); for (const [id, row] of live) map.set(id, row); setEntries([...map.values()].slice(-1000));
    }).catch(() => { /* The task's normal errors remain in chat. */ });
    return () => { disposed = true; unsubscribe(); };
  }, [sessionId]);
  return entries;
}

export function ExecutionActivity({ entries, running }: { entries: Entry[]; running: boolean }) {
  const [, tick] = useState(0);
  const [expanded, setExpanded] = useState(false);
  useEffect(() => { if (!running) return; const timer = setInterval(() => tick(value => value + 1), 1000); return () => clearInterval(timer); }, [running]);
  if (!entries.length) return null;
  const current = entries.filter(row => row.estado === 'executando').at(-1);
  const failed = entries.filter(row => row.estado === 'falhou').length;
  const commands = entries.filter(row => row.tipo === 'comando').length;
  const edits = entries.filter(row => row.tipo === 'arquivo').length;
  const searches = entries.filter(row => ['leitura', 'busca', 'axon'].includes(row.tipo)).length;
  const summary = [commands && `${commands} comando${commands === 1 ? '' : 's'}`, edits && `${edits} ediç${edits === 1 ? 'ão' : 'ões'}`, searches && `${searches} consulta${searches === 1 ? '' : 's'}`].filter(Boolean).join(' · ') || 'Conexão com a CLI';
  const seconds = Math.max(0, Math.round(((running ? Date.now() : new Date(entries.at(-1)!.fim_timestamp ?? entries.at(-1)!.inicio_timestamp).getTime()) - new Date(entries[0].inicio_timestamp).getTime()) / 1000));
  return <details className="execution-activity" onToggle={event => setExpanded(event.currentTarget.open)}><summary><span className={`execution-indicator ${running ? 'running' : failed ? 'attention' : ''}`}>{running ? <LoaderCircle size={13} className="spin" /> : failed ? <CircleX size={13} /> : <Check size={13} />}</span><span className="execution-summary"><strong>{running && current ? current.titulo : 'Ações executadas'}</strong><span>{summary}</span></span><span className="execution-duration"><Clock size={11} />{seconds < 60 ? `${seconds}s` : `${Math.floor(seconds / 60)}min ${seconds % 60}s`}</span><ChevronDown size={12} /></summary>
    {expanded && <ol>{entries.map(row => <li key={row.id} className={row.estado}><div className="execution-item-heading">{row.tipo === 'comando' ? <Terminal size={13} /> : row.tipo === 'arquivo' ? <FileCode size={13} /> : row.tipo === 'axon' ? <Database size={13} /> : <Search size={13} />}<strong>{row.titulo}</strong><span>{row.estado === 'executando' ? 'Em execução' : row.estado === 'falhou' ? 'Falhou' : row.estado === 'interrompida' ? 'Interrompido' : 'Concluído'}{typeof row.codigo_saida === 'number' ? ` · saída ${row.codigo_saida}` : ''}</span></div>{row.detalhe && <code>{row.detalhe}</code>}{row.saida && <CommandOutput value={row.saida} />}</li>)}</ol>}
  </details>;
}

function CommandOutput({ value }: { value: string }) {
  const [open, setOpen] = useState(false);
  return <details className="execution-output" onToggle={event => setOpen(event.currentTarget.open)}><summary>Ver saída</summary>{open && <pre>{value}</pre>}</details>;
}
