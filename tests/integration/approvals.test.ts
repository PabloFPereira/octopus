import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { Store } from '../../packages/persistence';
import { SessionManager } from '../../packages/core';
import { canonicalDirectory } from '../../packages/security';
import type { AgentAvailability } from '../../packages/contracts';

const agent: AgentAvailability = { agente_id: 'simulado', nome: 'simulado', disponivel: true, executavel: null, versao: '1', motivo: null, capacidades: { streaming: true, retomada: false, aprovacao: true, politica: 'teste' } };
test('aprovação permanece pendente até decisão explícita; recusa e cancelamento não aprovam operações', async () => {
  const directory = await mkdtemp(path.join(tmpdir(), 'octopus-permissions-'));
  const store = new Store(':memory:', path.resolve('migrations/001_initial.sql'));
  const manager = new SessionManager(store, [agent], () => {}, { executable: process.execPath, script: path.resolve('packages/agents/simulator.mjs') });
  try {
    const project = store.createProject('Teste', await canonicalDirectory(directory));
    const session = await manager.createSession(project.projeto_id, 'simulado', 'Revisão', { modelo: '', esforco: 'padrao', modo_acesso: 'aprovacao' });
    await manager.send(session.sessao_id, 'teste');
    const execution = store.messages(session.sessao_id)[0].execucao_id;
    let settled = false;
    const decision = manager.requestApproval(session.sessao_id, execution, 'Write', { file_path: 'demo.txt', content: 'demo' }).then(value => { settled = true; return value; });
    await new Promise(resolve => setTimeout(resolve, 250));
    assert.equal(settled, false); assert.equal(store.session(session.sessao_id).estado, 'aguardando_aprovacao');
    const pending = store.approvals()[0];
    assert.throws(() => manager.resolveApproval('other-session', pending.aprovacao_id, true), /não pertence/);
    manager.resolveApproval(session.sessao_id, pending.aprovacao_id, false);
    assert.equal(await decision, false); assert.equal(store.approvals()[0].estado, 'recusada');
    assert.equal(store.session(session.sessao_id).estado, 'executando');
    const allowed = manager.requestApproval(session.sessao_id, execution, 'Edit', { file_path: 'demo.txt' });
    const second = store.approvals().find(row => row.estado === 'pendente')!;
    manager.resolveApproval(session.sessao_id, second.aprovacao_id, true);
    assert.equal(await allowed, true);
    assert.throws(() => manager.resolveApproval(session.sessao_id, second.aprovacao_id, true), /já foi respondida/);
    const cancelled = manager.requestApproval(session.sessao_id, execution, 'Bash', { command: 'test' });
    await manager.cancel(session.sessao_id);
    assert.equal(await cancelled, false);
    assert.equal(store.approvals().filter(row => row.estado === 'pendente').length, 0);
    assert.ok(store.approvals().some(row => row.estado === 'cancelada'));
  } finally { await manager.shutdown(); store.close(); await rm(directory, { recursive: true, force: true }); }
});

test('retomada do banco cancela aprovações órfãs e preserva configurações e modelo efetivo', async () => {
  const store = new Store(':memory:', path.resolve('migrations/001_initial.sql'));
  try {
    const project = store.createProject('Teste', process.cwd());
    const session = store.createSession(project, 'claude', 'Sessão');
    store.configureAgent(session.sessao_id, { modelo: 'haiku', esforco: 'padrao', modo_acesso: 'aprovacao' });
    const execution = store.startExecution(session.sessao_id, 'teste');
    store.setModel(session.sessao_id, execution.id, 'claude-haiku-model-confirmed');
    store.addApproval(session.sessao_id, execution.id, 'Write', '{}');
    assert.equal(store.session(session.sessao_id).estado, 'aguardando_aprovacao');
    store.reconcile();
    const restored = store.session(session.sessao_id);
    assert.equal(restored.estado, 'interrompida'); assert.equal(restored.modelo, 'haiku'); assert.equal(restored.modo_acesso, 'aprovacao');
    assert.equal(restored.modelo_efetivo, 'claude-haiku-model-confirmed'); assert.equal(store.approvals()[0].estado, 'cancelada');
    assert.equal(store.messages(session.sessao_id)[0].modelo, 'claude-haiku-model-confirmed');
  } finally { store.close(); }
});
