import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { Store } from '../../packages/persistence';
import { SessionManager } from '../../packages/core';
import { budgetMonthStart, emptyUsage } from '../../packages/core/usage';
import { claudeUsage, codexUsage } from '../../packages/agents/usage';
import type { AgentAvailability, TokenUsage } from '../../packages/contracts';

const migration = path.resolve('migrations/001_initial.sql');
const usage = (input: number, output = 20, cost: number | null = 0.02): TokenUsage => ({ entrada: input, saida: output, cache_leitura: Math.floor(input / 2), cache_escrita: 0, raciocinio: 0, total: input + output, custo_usd: cost });

test('consumo diferencia acumulados retomados, não duplica eventos e mantém cache como parte da entrada', () => {
  const store = new Store(':memory:', migration);
  try {
    const project = store.createProject('Projeto', process.cwd()); const session = store.createSession(project, 'claude', 'Sessão');
    const first = store.startExecution(session.sessao_id, 'Primeiro'); store.setExternalId(session.sessao_id, 'native-1');
    const initial = usage(100);
    store.recordUsage(session.sessao_id, first.id, { acumulado: initial });
    store.recordUsage(session.sessao_id, first.id, { acumulado: initial });
    store.finishExecution(session.sessao_id, first.id, 'concluida', 0, null);
    const second = store.startExecution(session.sessao_id, 'Segundo');
    store.recordUsage(session.sessao_id, second.id, { acumulado: usage(180, 45, 0.05) });
    store.recordUsage(session.sessao_id, second.id, { acumulado: usage(180, 45, 0.05) });
    const report = store.usage({ projeto_id: project.projeto_id });
    assert.equal(report.medidas, 2); assert.equal(report.sem_medicao, 0); assert.equal(report.parciais, 0);
    assert.equal(report.totais.entrada, 180); assert.equal(report.totais.saida, 45); assert.equal(report.totais.cache_leitura, 90); assert.equal(report.totais.total, 225);
    assert.ok(Math.abs(report.totais.custo_usd! - 0.05) < 1e-8);
    assert.equal(store.monthTokens(), 225);
    assert.equal(store.usage({ agente_id: 'codex' }).medidas, 0);
    assert.equal(store.usage({ inicio: '2999-01-01T00:00:00.000Z' }).medidas, 0);
    assert.equal(store.usage({ sessao_id: randomUUID() }).medidas, 0);
  } finally { store.close(); }
});

test('histórico anterior sem base é parcial e não é atribuído integralmente ao novo turno', () => {
  const store = new Store(':memory:', migration);
  try {
    const project = store.createProject('Histórico', process.cwd()); const session = store.createSession(project, 'codex', 'Retomada antiga');
    store.setExternalId(session.sessao_id, 'native-antigo');
    const first = store.startExecution(session.sessao_id, 'Novo pedido');
    store.recordUsage(session.sessao_id, first.id, { acumulado: usage(1000, 200, 2), turno: usage(100, 20, null) });
    store.recordUsage(session.sessao_id, first.id, { acumulado: usage(1050, 210, 2.1), turno: usage(50, 10, null) });
    let report = store.usage(); assert.equal(report.totais.total, 180); assert.equal(report.parciais, 1); assert.equal(report.totais.custo_usd, null);
    const second = store.startExecution(session.sessao_id, 'Outro pedido');
    store.recordUsage(session.sessao_id, second.id, { acumulado: usage(1100, 220, 2.2) });
    report = store.usage(); assert.equal(report.totais.total, 240); assert.equal(report.parciais, 1);
    const third = store.startExecution(session.sessao_id, 'Contador reiniciado');
    store.recordUsage(session.sessao_id, third.id, { acumulado: usage(30, 5, 0.001) });
    store.recordUsage(session.sessao_id, third.id, { acumulado: usage(40, 8, 0.002) });
    assert.equal(store.usage().totais.total, 288);
    store.startExecution(session.sessao_id, 'Sem resultado do provedor');
    assert.equal(store.usage().sem_medicao, 1);
  } finally { store.close(); }
});

test('normalização de ambos os agentes preserva cache, raciocínio e estimativas sem somá-los duas vezes', () => {
  const claude = claudeUsage({ modelUsage: { haiku: { inputTokens: 100, outputTokens: 40, cacheReadInputTokens: 200, cacheCreationInputTokens: 30 } }, usage: { input_tokens: 100, output_tokens: 40, cache_read_input_tokens: 200, cache_creation_input_tokens: 30 }, total_cost_usd: 0.123 });
  assert.equal(claude!.acumulado.entrada, 330); assert.equal(claude!.acumulado.total, 370); assert.equal(claude!.acumulado.custo_usd, 0.123);
  const codex = codexUsage({ total: { inputTokens: 330, outputTokens: 40, cachedInputTokens: 200, reasoningOutputTokens: 15, totalTokens: 370 }, last: { inputTokens: 20, outputTokens: 5, totalTokens: 25 } });
  assert.equal(codex!.acumulado.total, 370); assert.equal(codex!.acumulado.raciocinio, 15); assert.equal(codex!.acumulado.custo_usd, null);
  assert.equal(claudeUsage({ modelUsage: {} }), null); assert.equal(codexUsage({}), null);
});

test('limite mensal bloqueia novos envios reais antes de gravar o prompt e pode ser alterado', async () => {
  const store = new Store(':memory:', migration);
  const agents: AgentAvailability[] = ['claude', 'simulado'].map(id => ({ agente_id: id as 'claude' | 'simulado', nome: id, disponivel: true, executavel: 'fixture', versao: 'teste', motivo: null, capacidades: { streaming: true, retomada: true, aprovacao: true, politica: 'teste' } }));
  const manager = new SessionManager(store, agents, () => {}, { executable: process.execPath, script: path.resolve('packages/agents/simulator.mjs') }, 6, undefined, { claude: options => ({ cancel: async () => options.onExit({ code: null, cancelled: true, completed: false, error: null }) }) });
  try {
    const project = store.createProject('Orçamento', process.cwd()); const session = store.createSession(project, 'claude', 'Sessão');
    const first = store.startExecution(session.sessao_id, 'Consumido'); store.setExternalId(session.sessao_id, 'native-budget');
    store.recordUsage(session.sessao_id, first.id, { acumulado: usage(100) }); store.setState(session.sessao_id, 'ociosa');
    store.saveBudget({ limite_mensal: 120, bloquear: true });
    await assert.rejects(manager.send(session.sessao_id, 'Não deve persistir'), /Limite mensal/);
    assert.equal(store.messages(session.sessao_id).length, 1);
    store.saveBudget({ limite_mensal: null, bloquear: false });
    await manager.send(session.sessao_id, 'Permitido'); assert.equal(manager.activeCount, 1);
    assert.equal(store.messages(session.sessao_id)[1].conteudo, 'Permitido');
  } finally { await manager.shutdown(); store.close(); }
});

test('limite mensal usa o mês de São Paulo na mudança do mês UTC', () => {
  assert.equal(budgetMonthStart(new Date('2026-12-01T01:00:00Z')), '2026-11-01T03:00:00.000Z');
  assert.equal(budgetMonthStart(new Date('2026-12-01T04:00:00Z')), '2026-12-01T03:00:00.000Z');
});

test('notificação abre histórico encerrado e projeto arquivado sem exigir que a pasta exista', () => {
  const store = new Store(':memory:', migration);
  try {
    const project = store.createProject('Projeto arquivado', 'C:/pasta-que-nao-existe'); const session = store.createSession(project, 'claude', 'Histórico');
    const execution = store.startExecution(session.sessao_id, 'Pedido antigo');
    const notice = store.notice(session.sessao_id, execution.id, 'concluida')!;
    store.setState(session.sessao_id, 'encerrada'); store.archiveProject(project.projeto_id);
    const target = store.openNotifiedSession(session.sessao_id, notice.notificacao_id);
    assert.equal(target.projeto.nome, 'Projeto arquivado'); assert.equal(target.projeto.arquivado, true); assert.equal(target.sessao.estado, 'encerrada');
    assert.equal(store.notices()[0].lida, true);
    assert.throws(() => store.openNotifiedSession(session.sessao_id, randomUUID()), /não pertence/);
    assert.deepEqual(store.usage().totais, emptyUsage());
  } finally { store.close(); }
});
