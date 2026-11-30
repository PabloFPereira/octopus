import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { once } from 'node:events';
import { EventEmitter } from 'node:events';
import { Store } from '../../packages/persistence';
import { SessionManager } from '../../packages/core';
import { runProcess } from '../../packages/processes';
import { canonicalDirectory } from '../../packages/security';
import type { AgentAvailability, AppEvent } from '../../packages/contracts';

const migration = path.resolve('migrations/001_initial.sql');
const simulator = { executable: process.execPath, script: path.resolve('packages/agents/simulator.mjs') };
const agents: AgentAvailability[] = ['simulado', 'codex', 'claude'].map(id => ({ agente_id: id as AgentAvailability['agente_id'], nome: id, disponivel: true,
  versao: 'teste', executavel: process.execPath, motivo: null, capacidades: { streaming: true, retomada: false, aprovacao: false, politica: 'teste' } }));
async function waitFor(predicate: () => boolean, timeout = 12000): Promise<void> {
  const end = Date.now() + timeout;
  while (!predicate()) { if (Date.now() > end) throw new Error('Tempo de teste excedido.'); await new Promise(resolve => setTimeout(resolve, 25)); }
}

test('seis processos isolados, notificações idempotentes e histórico recuperável', async () => {
  const folder = await mkdtemp(path.join(tmpdir(), 'octopus-foundation-'));
  let store = new Store(path.join(folder, 'test.sqlite'), migration);
  const events: AppEvent[] = [];
  const manager = new SessionManager(store, agents, event => events.push(structuredClone(event)), simulator);
  try {
    const project = store.createProject('Projeto teste', await canonicalDirectory(folder));
    const sessions = await Promise.all(Array.from({ length: 7 }, (_, i) => manager.createSession(project.projeto_id, 'simulado', `Sessão ${i}`)));
    await Promise.all(sessions.slice(0, 6).map((s, i) => manager.send(s.sessao_id, `Prompt ${i}`)));
    assert.equal(manager.activeCount, 6);
    await assert.rejects(manager.send(sessions[6].sessao_id, 'Excedente'), /Limite de 6/);
    await waitFor(() => manager.activeCount === 0);
    assert.equal(store.notices().length, 6);
    for (let i = 0; i < 6; i++) {
      const session = sessions[i]; const messages = store.messages(session.sessao_id);
      assert.equal(messages[0].conteudo, `Prompt ${i}`);
      assert.equal(messages.length, 2);
      assert.ok(messages[1].conteudo.includes('demonstração'));
      assert.equal(store.session(session.sessao_id).estado, 'ociosa');
      const deltas = events.filter((e): e is Extract<AppEvent, { tipo: 'delta' }> => e.tipo === 'delta' && e.sessao_id === session.sessao_id);
      assert.equal(deltas.map(d => d.conteudo).join(''), messages[1].conteudo);
      assert.ok(deltas.every(d => d.execucao_id === messages[1].execucao_id));
      assert.equal(store.notice(session.sessao_id, messages[1].execucao_id, 'concluida'), null);
    }
    store.close(); store = new Store(path.join(folder, 'test.sqlite'), migration); store.reconcile();
    assert.equal(store.sessions().length, 7); assert.equal(store.notices().length, 6);
    assert.ok(store.messages(sessions[0].sessao_id)[1].conteudo.includes('demonstração'));
  } finally { await manager.shutdown(); store.close(); await rm(folder, { recursive: true, force: true }); }
});

test('cancelar uma sessão não interrompe outras e libera a vaga somente após a saída', async () => {
  const folder = await mkdtemp(path.join(tmpdir(), 'octopus-cancel-')); const store = new Store(':memory:', migration);
  const manager = new SessionManager(store, agents, () => {}, simulator);
  try {
    const project = store.createProject('Teste', await canonicalDirectory(folder));
    const first = await manager.createSession(project.projeto_id, 'simulado', 'Primeira');
    const second = await manager.createSession(project.projeto_id, 'simulado', 'Segunda');
    await manager.send(first.sessao_id, 'A'); await manager.send(second.sessao_id, 'B');
    await new Promise(resolve => setTimeout(resolve, 350));
    await manager.cancel(first.sessao_id);
    await waitFor(() => manager.activeCount === 0);
    assert.equal(store.session(first.sessao_id).estado, 'interrompida'); assert.equal(store.session(second.sessao_id).estado, 'ociosa');
    assert.ok(store.notices().some(n => n.sessao_id === first.sessao_id && n.tipo === 'cancelada'));
    assert.ok(store.notices().some(n => n.sessao_id === second.sessao_id && n.tipo === 'concluida'));
    await manager.send(first.sessao_id, 'Novo turno'); await waitFor(() => manager.activeCount === 0);
    assert.equal(store.messages(first.sessao_id).filter(m => m.papel === 'usuario').length, 2);
  } finally { await manager.shutdown(); store.close(); await rm(folder, { recursive: true, force: true }); }
});

test('reinício reconcilia execução persistida e mantém uma notificação por interrupção', () => {
  const store = new Store(':memory:', migration);
  try {
    const project = store.createProject('Projeto', process.cwd()); const session = store.createSession(project, 'simulado', 'Sessão');
    store.startExecution(session.sessao_id, 'Prompt confirmado'); store.reconcile(); store.reconcile();
    assert.equal(store.session(session.sessao_id).estado, 'interrompida');
    assert.equal(store.notices().length, 1); assert.equal(store.notices()[0].tipo, 'interrompida');
    assert.equal(store.messages(session.sessao_id)[0].conteudo, 'Prompt confirmado');
  } finally { store.close(); }
});

test('caminhos inválidos são recusados e sessões reais podem compartilhar o projeto', async () => {
  const folder = await mkdtemp(path.join(tmpdir(), 'octopus-paths-')); const store = new Store(':memory:', migration);
  const manager = new SessionManager(store, agents, () => {}, simulator);
  try {
    await assert.rejects(canonicalDirectory('relative/path'), /absoluto/);
    await assert.rejects(canonicalDirectory(path.join(folder, 'missing')), /inexistente/);
    const project = store.createProject('Projeto', await canonicalDirectory(folder));
    const sessions = await Promise.all([manager.createSession(project.projeto_id, 'codex', 'A'), manager.createSession(project.projeto_id, 'claude', 'B'), manager.createSession(project.projeto_id, 'claude', 'Outra')]);
    assert.equal(new Set(sessions.map(s => s.sessao_id)).size, 3);
    assert.ok(sessions.every(s => s.caminho_execucao === project.caminho_diretorio && s.estado === 'ociosa'));
  } finally { await manager.shutdown(); store.close(); await rm(folder, { recursive: true, force: true }); }
});

test('código zero sem término estruturado não é sucesso; JSON fragmentado preserva UTF-8', async () => {
  const folder = await mkdtemp(path.join(tmpdir(), 'octopus-protocol-'));
  try {
    const script = path.join(folder, 'fixture.mjs');
    await writeFile(script, 'process.stdout.write("{\\"type\\":\\"delta\\",\\"text\\":\\"ação\\"}\\n");');
    const emitter = new EventEmitter(); const resultPromise = once(emitter, 'done'); let text = '';
    runProcess({ executable: process.execPath, args: [script], cwd: folder, prompt: 'teste', agent: 'simulado',
      onSignal: signal => { if (signal.type === 'text') text += signal.text; }, onExit: result => emitter.emit('done', result) });
    const [result] = await resultPromise;
    assert.equal(text, 'ação'); assert.equal(result.completed, false); assert.match(result.error, /indeterminado/);
    await writeFile(script, `const bytes = Buffer.from(JSON.stringify({type:'delta', text:'ação 🐙'})+'\\n'+JSON.stringify({type:'done'})+'\\n'); for (const byte of bytes) { process.stdout.write(Buffer.from([byte])); await new Promise(r=>setTimeout(r,1)); }`);
    text = ''; const secondPromise = once(emitter, 'done');
    runProcess({ executable: process.execPath, args: [script], cwd: folder, prompt: 'teste', agent: 'simulado', onSignal: signal => { if (signal.type === 'text') text += signal.text; }, onExit: result => emitter.emit('done', result) });
    const [second] = await secondPromise; assert.equal(text, 'ação 🐙'); assert.equal(second.completed, true); assert.equal(second.error, null);
  } finally { await rm(folder, { recursive: true, force: true }); }
});
