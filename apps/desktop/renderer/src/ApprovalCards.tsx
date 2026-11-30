import { useState } from 'react';
import { Check, ShieldQuestion, X } from 'lucide-react';
import type { Approval } from '../../../../packages/contracts';
function OperationPreview({ approval }: { approval: Approval }) {
  let input: Record<string, any>;
  try { input = JSON.parse(approval.entrada); } catch { return <pre>{approval.entrada}</pre>; }
  const command = typeof input.command === 'string' ? input.command : input.item?.command;
  const file = typeof input.file_path === 'string' ? input.file_path : null;
  const changes = Array.isArray(input.item?.changes) ? input.item.changes : [];
  const permissions = input.permissions ?? input.additionalPermissions;
  const recognizable = command || file || changes.length || permissions;
  return <div className="operation-preview">
    {(input.reason || input.description) && <p>{String(input.reason || input.description)}</p>}
    {input.cwd && <p className="operation-location">Diretório: <code>{String(input.cwd)}</code></p>}
    {command && <><span className="operation-label">Comando</span><pre>{String(command)}</pre></>}
    {file && <><p className="operation-location">Arquivo: <code>{file}</code></p>
      {typeof input.content === 'string' && <><span className="operation-label">Conteúdo proposto</span><pre>{input.content}</pre></>}
      {typeof input.old_string === 'string' && <><span className="operation-label">Trecho atual</span><pre>{input.old_string}</pre></>}
      {typeof input.new_string === 'string' && <><span className="operation-label">Substituir por{input.replace_all ? ' em todas as ocorrências' : ''}</span><pre>{input.new_string}</pre></>}
    </>}
    {changes.map((change: any, index: number) => <div key={index}><p className="operation-location">Arquivo: <code>{String(change.path ?? '')}</code></p><pre>{String(change.diff ?? JSON.stringify(change, null, 2))}</pre></div>)}
    {permissions && <><span className="operation-label">Permissões adicionais solicitadas</span><pre>{JSON.stringify(permissions, null, 2)}</pre></>}
    {input.grantRoot && <p className="operation-location">Acesso solicitado à pasta: <code>{String(input.grantRoot)}</code></p>}
    {recognizable ? <details className="operation-details"><summary>Detalhes completos da solicitação</summary><pre>{approval.entrada}</pre></details> : <pre>{approval.entrada}</pre>}
  </div>;
}
export function ApprovalCards({ approvals, fail }: { approvals: Approval[]; fail: (error: unknown) => void }) {
  const [busy, setBusy] = useState<string | null>(null);
  if (!approvals.length) return null;
  const respond = async (approval: Approval, allow: boolean) => {
    setBusy(approval.aprovacao_id);
    try { await window.octopus.aprovar(approval.sessao_id, approval.aprovacao_id, allow); } catch (error) { fail(error); } finally { setBusy(null); }
  };
  return <div className="approval-cards" role="region" aria-label="Aprovações pendentes">{approvals.map(approval => <div className="approval-card" key={approval.aprovacao_id}><header><ShieldQuestion size={17} /><div><strong>Aprovação necessária</strong><small>{approval.ferramenta}</small></div></header><OperationPreview approval={approval} /><div className="approval-actions"><span>Esta decisão vale somente para esta operação.</span><button disabled={Boolean(busy)} className="secondary-button" onClick={() => respond(approval, false)}><X size={13} /> Recusar</button><button disabled={Boolean(busy)} className="primary-button" onClick={() => respond(approval, true)}><Check size={13} /> Aprovar operação</button></div></div>)}</div>;
}
