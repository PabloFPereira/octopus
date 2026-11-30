import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Store } from '../../packages/persistence';
import { SessionManager } from '../../packages/core';
import type { AgentAvailability } from '../../packages/contracts';
import type { AgentRunOptions, AgentRunner } from '../../packages/agents/runtime';
import path from 'node:path';
import { canonicalDirectory } from '../../packages/security';

test('Claude e Codex executam no mesmo projeto com retomada, aprovação e cancelamento separados', async () => {
  const store = new Store(':memory:', path.resolve('migrations/001_initial.sql'));
  const runs = new Map<string, AgentRunOptions>();
  const runner: AgentRunner = options => {
    runs.set(options.session.sessao_id, options);
    options.onSignal({ type: 'native', id: `native-${options.session.sessao_id}` });
    return { cancel: async () => { options.onExit({ code: null, cancelled: true, completed: false, error: null }); } };
  };
  const agents: AgentAvailability[] = ['claude', 'codex'].map(id => ({ agente_id: id as 'claude' | 'codex', nome: id, disponivel: true,
    executavel: 'fixture', versao: 'teste', motivo: null, capacidades: { streaming: true, retomada: true, aprovacao: true, politica: 'teste' } }));
  const manager = new SessionManager(store, agents, () => {}, { executable: process.execPath, script: '' }, 6, undefined, { claude: runner, codex: runner });
  try {
    const project = store.createProject('Compartilhado', await canonicalDirectory(process.cwd()));
    const sessions = await Promise.all(Array.from({ length: 7 }, (_, i) => manager.createSession(project.projeto_id, i % 2 ? 'codex' : 'claude', `Tarefa ${i}`,
      { modelo: i % 2 ? 'modelo-codex' : 'haiku', esforco: 'padrao', modo_acesso: 'aprovacao' })));
    await Promise.all(sessions.slice(0, 6).map((session, i) => manager.send(session.sessao_id, `Pedido ${i}`)));
    assert.equal(manager.activeCount, 6);
    await assert.rejects(manager.send(sessions[6].sessao_id, 'Sétima tarefa'), /Limite de 6/);
    const [first, second] = sessions;
    for (const [i, session] of sessions.slice(0, 6).entries()) {
      const run = runs.get(session.sessao_id)!;
      assert.equal(run.session.caminho_execucao, project.caminho_diretorio);
      assert.equal(run.session.sessao_externa_id, null);
      assert.equal(run.prompt, `Pedido ${i}`);
      run.onSignal({ type: 'text', text: `Resposta exclusiva ${i}` });
    }
    const firstApproval = runs.get(first.sessao_id)!.onApproval('Write', { file_path: 'primeiro.txt' });
    const secondApproval = runs.get(second.sessao_id)!.onApproval('command', { command: 'fixture' });
    const pending = store.approvals();
    const approvalA = pending.find(a => a.sessao_id === first.sessao_id)!;
    const approvalB = pending.find(a => a.sessao_id === second.sessao_id)!;
    assert.throws(() => manager.resolveApproval(first.sessao_id, approvalB.aprovacao_id, true), /não pertence/);
    manager.resolveApproval(first.sessao_id, approvalA.aprovacao_id, true);
    assert.equal(await firstApproval, true);
    assert.equal(store.session(second.sessao_id).estado, 'aguardando_aprovacao');
    await manager.cancel(second.sessao_id);
    assert.equal(await secondApproval, false);
    assert.equal(manager.activeCount, 5);
    assert.equal(store.session(first.sessao_id).estado, 'executando');
    for (const session of sessions.slice(0, 6).filter(s => s.sessao_id !== second.sessao_id)) {
      runs.get(session.sessao_id)!.onExit({ code: 0, cancelled: false, completed: true, error: null });
    }
    assert.equal(manager.activeCount, 0);
    for (const [i, session] of sessions.slice(0, 6).entries()) {
      const messages = store.messages(session.sessao_id);
      assert.equal(messages[0].conteudo, `Pedido ${i}`);
      assert.equal(messages[1].conteudo, `Resposta exclusiva ${i}`);
      assert.equal(store.session(session.sessao_id).sessao_externa_id, `native-${session.sessao_id}`);
    }
    await manager.send(first.sessao_id, 'Continuar a primeira tarefa');
    assert.equal(runs.get(first.sessao_id)!.session.sessao_externa_id, `native-${first.sessao_id}`);
    assert.equal(runs.get(first.sessao_id)!.session.modelo, 'haiku');
    assert.equal(store.messages(second.sessao_id).length, 2);
  } finally { await manager.shutdown(); store.close(); }
});
