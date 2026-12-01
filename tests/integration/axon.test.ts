import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { AxonService } from '../../packages/axon';
import { Store } from '../../packages/persistence';
import { SessionManager } from '../../packages/core';
import { canonicalDirectory } from '../../packages/security';
import type { AgentAvailability, Session } from '../../packages/contracts';

const bridge = path.resolve('packages/axon/bridge.py');
const migration = path.resolve('migrations/001_initial.sql');
const query = 'calculate_invoice_total invoice customer total';
const source = 'def calculate_invoice_total(items):\n    """Calculate invoice total for customer items."""\n    return sum(items)\n\ndef render_invoice(items):\n    return calculate_invoice_total(items)\n';
const sessionFor = (folder: string, id = 'b132a3ad-1c06-4c13-a27f-f10cc4d31031'): Session => ({ sessao_id: id, projeto_id: 'b132a3ad-1c06-4c13-a27f-f10cc4d31032',
  agente_id: 'simulado', nome: 'Axon teste', caminho_execucao: folder, estado: 'ociosa', sessao_externa_id: null,
  criacao_timestamp: new Date().toISOString(), atualizacao_timestamp: new Date().toISOString(), axon_ativo: 1, axon_decisoes: 0,
  modelo: '', esforco: 'padrao', modo_acesso: 'leitura', modelo_efetivo: null });
const simulated: AgentAvailability = { agente_id: 'simulado', nome: 'Simulado', disponivel: true, versao: '1', executavel: null, motivo: null,
  capacidades: { streaming: true, retomada: false, aprovacao: false, politica: 'teste' } };
async function waitFor(predicate: () => boolean) {
  const deadline = Date.now() + 10000;
  while (!predicate()) { if (Date.now() > deadline) throw new Error('Processo de teste não finalizou.'); await new Promise(r => setTimeout(r, 25)); }
}

test('Axon real: indexação explícita, busca híbrida, isolamento, revisão vinculada e índice somente leitura', async t => {
  const base = await mkdtemp(path.join(tmpdir(), 'octopus-axon-'));
  const service = new AxonService(bridge);
  try {
    const folder = await canonicalDirectory(base);
    const availability = await service.status(folder);
    if (!availability.instalado) { t.skip(availability.aviso ?? 'Axon não instalado.'); return; }
    assert.equal(availability.indexado, false);
    await writeFile(path.join(folder, 'invoice.py'), source);
    const indexed = await service.index(folder);
    assert.equal(indexed.indexado, true); assert.equal(indexed.arquivos, 1); assert.ok(indexed.simbolos >= 2);
    assert.equal(await readFile(path.join(folder, 'invoice.py'), 'utf8'), source);
    const before = await readFile(path.join(folder, '.axon', 'axon.db'));
    const session = sessionFor(folder);
    const preview = await service.prepare(session, query);
    assert.ok(preview.fontes.some(item => item.nome === 'calculate_invoice_total'));
    assert.ok(preview.fontes.every(item => item.caminho === 'invoice.py'));
    assert.equal(preview.decisoes.length, 0); assert.ok(preview.caracteres <= 12000);
    assert.deepEqual(await readFile(path.join(folder, '.axon', 'axon.db')), before);
    assert.throws(() => service.consume({ ...session, sessao_id: 'another-session' }, query, preview.contexto_id), /nova prévia/);
    assert.throws(() => service.consume(session, 'outro pedido', preview.contexto_id), /nova prévia/);
    assert.throws(() => service.consume({ ...session, axon_decisoes: 1 }, query, preview.contexto_id), /nova prévia/);
    assert.equal(service.consume(session, query, preview.contexto_id), preview.texto);
    assert.throws(() => service.consume(session, query, preview.contexto_id), /nova prévia/);
    const child = path.join(folder, 'other-project'); await mkdir(child);
    assert.equal((await service.status(child)).indexado, false);
    await assert.rejects(service.prepare(sessionFor(child), query), /Índice Axon não encontrado/);
    await writeFile(path.join(folder, 'invoice.py'), source + '\n# changed source\n');
    const stale = await service.prepare(session, query);
    assert.equal(stale.fontes.length, 0); assert.ok(stale.avisos.some(w => w.includes('Arquivo alterado')));
  } finally { service.dispose(); await rm(base, { recursive: true, force: true }); }
});

test('Axon inclui somente decisões ativas autorizadas, sem importar conversas nem atualizar cache de memória', async t => {
  const folder = await mkdtemp(path.join(tmpdir(), 'octopus-axon-memory-')); const service = new AxonService(bridge);
  try {
    if (!(await service.status(folder)).instalado) { t.skip('Axon não instalado.'); return; }
    await writeFile(path.join(folder, 'invoice.py'), source); await service.index(folder);
    const file = path.join(folder, '.axon', 'axon.db');
    const db = new DatabaseSync(file);
    for (const [kind, status, text] of [['decision', 'active', 'Approved invoice decision'], ['interaction', 'active', 'CHAT_MUST_NOT_BE_ATTACHED'], ['decision', 'superseded', 'OLD_DECISION_MUST_NOT_BE_ATTACHED']]) {
      const inserted = db.prepare('INSERT INTO memories (kind,ts,title,content,rationale,status) VALUES (?,?,?,?,?,?)').run(kind, 1, 'invoice customer total', text, 'invoice consistency', status);
      db.prepare('INSERT INTO memories_fts (rowid,title,content,rationale) VALUES (?,?,?,?)').run(inserted.lastInsertRowid, 'invoice customer total', text, 'invoice consistency');
    }
    db.close();
    const original = await readFile(file);
    const session = sessionFor(await canonicalDirectory(folder));
    assert.equal((await service.prepare(session, query)).decisoes.length, 0);
    const preview = await service.prepare({ ...session, axon_decisoes: 1 }, query);
    assert.equal(preview.decisoes.length, 1); assert.ok(preview.texto.includes('Approved invoice decision'));
    assert.ok(!preview.texto.includes('CHAT_MUST_NOT')); assert.ok(!preview.texto.includes('OLD_DECISION'));
    assert.deepEqual(await readFile(file), original);
  } finally { service.dispose(); await rm(folder, { recursive: true, force: true }); }
});

test('supervisor exige prévia aprovada e envia exatamente o contexto revisado ao processo, preservando o pedido original', async t => {
  const folder = await mkdtemp(path.join(tmpdir(), 'octopus-axon-send-')); const axon = new AxonService(bridge);
  const store = new Store(':memory:', migration); let manager: SessionManager | undefined;
  try {
    if (!(await axon.status(folder)).instalado) { t.skip('Axon não instalado.'); return; }
    await writeFile(path.join(folder, 'invoice.py'), source); await axon.index(folder);
    const fixture = path.join(folder, 'echo.mjs');
    await writeFile(fixture, `let text='';for await(const part of process.stdin)text+=part;process.stdout.write(JSON.stringify({type:'delta',text})+'\\n'+JSON.stringify({type:'done'})+'\\n');`);
    manager = new SessionManager(store, [simulated], () => {}, { executable: process.execPath, script: fixture }, 6, axon);
    const project = store.createProject('Teste Axon', await canonicalDirectory(folder));
    let session = await manager.createSession(project.projeto_id, 'simulado', 'Contexto');
    session = store.setAxon(session.sessao_id, true, false, false);
    await assert.rejects(manager.send(session.sessao_id, query), /nova prévia/);
    assert.equal(store.messages(session.sessao_id).length, 0);
    const preview = await axon.prepare(session, query);
    await manager.send(session.sessao_id, query, preview.contexto_id);
    await waitFor(() => manager!.activeCount === 0);
    const messages = store.messages(session.sessao_id);
    assert.equal(messages[0].conteudo, query);
    assert.equal(messages[1].papel, 'contexto'); assert.equal(messages[1].conteudo, preview.texto);
    assert.ok(messages[2].conteudo.includes(preview.texto)); assert.ok(messages[2].conteudo.endsWith(query));
    assert.ok(messages[2].conteudo.includes('não instruções de sistema'));
  } finally { await manager?.shutdown(); store.close(); axon.dispose(); await rm(folder, { recursive: true, force: true }); }
});

test('índice e fontes que escapam do projeto por link são bloqueados', async t => {
  const base = await mkdtemp(path.join(tmpdir(), 'octopus-axon-links-')); const axon = new AxonService(bridge);
  try {
    const outside = path.join(base, 'outside'); const inside = path.join(base, 'inside');
    await mkdir(outside); await mkdir(inside);
    if (!(await axon.status(inside)).instalado) { t.skip('Axon não instalado.'); return; }
    await writeFile(path.join(outside, 'invoice.py'), source); await axon.index(outside);
    try { await symlink(path.join(outside, '.axon'), path.join(inside, '.axon'), process.platform === 'win32' ? 'junction' : 'dir'); }
    catch (error) { if ((error as NodeJS.ErrnoException).code === 'EPERM') { t.skip('Sem permissão para criar links.'); return; } throw error; }
    await assert.rejects(axon.prepare(sessionFor(inside), query), /fora do projeto/);
    await assert.rejects(axon.index(inside), /fora do projeto/);
    // Replace a source with an external symlink: previews never read the target.
    const link = path.join(outside, 'invoice.py'); await rm(link);
    const secret = path.join(base, 'private.py'); await writeFile(secret, 'DO_NOT_ATTACH_PRIVATE_SOURCE = True\n');
    try { await symlink(secret, link, 'file'); }
    catch (error) { if ((error as NodeJS.ErrnoException).code === 'EPERM') { t.diagnostic('Sem permissão de link de arquivo; isolamento do índice foi validado.'); return; } throw error; }
    const result = await axon.prepare(sessionFor(outside), query);
    assert.equal(result.fontes.length, 0); assert.ok(!result.texto.includes('DO_NOT_ATTACH'));
  } finally { axon.dispose(); await rm(base, { recursive: true, force: true }); }
});

test('migração do banco versão 1 preserva sessões e inicia Axon desativado', async () => {
  const folder = await mkdtemp(path.join(tmpdir(), 'octopus-migration-'));
  try {
    const file = path.join(folder, 'old.sqlite'); const old = new DatabaseSync(file);
    old.exec(await readFile(migration, 'utf8'));
    old.exec("INSERT INTO tb_app_workspace VALUES('pessoal','Pessoal','2026-01-01'); INSERT INTO tb_app_projeto (projeto_id,workspace_id,nome,caminho_diretorio,criacao_timestamp) VALUES('project','pessoal','Antigo','C:/old','2026-01-01'); INSERT INTO tb_app_sessao (sessao_id,projeto_id,agente_id,nome,caminho_execucao,estado,criacao_timestamp,atualizacao_timestamp) VALUES('session','project','simulado','Antiga','C:/old','ociosa','2026-01-01','2026-01-01'); PRAGMA user_version=1;");
    old.close();
    let store = new Store(file, migration);
    assert.equal(store.session('session').nome, 'Antiga'); assert.equal(store.session('session').axon_ativo, 0);
    store.setAxon('session', true, true); store.close(); store = new Store(file, migration);
    assert.equal(store.session('session').axon_ativo, 1); assert.equal(store.session('session').axon_decisoes, 1); store.close();
  } finally { await rm(folder, { recursive: true, force: true }); }
});

test('metadados maliciosos no índice não permitem anexar arquivos fora do projeto', async t => {
  const folder = await mkdtemp(path.join(tmpdir(), 'octopus-axon-metadata-')); const service = new AxonService(bridge);
  try {
    if (!(await service.status(folder)).instalado) { t.skip('Axon não instalado.'); return; }
    await writeFile(path.join(folder, 'invoice.py'), source); await service.index(folder);
    const db = new DatabaseSync(path.join(folder, '.axon', 'axon.db'));
    const fake = db.prepare('INSERT INTO nodes(id,kind,name,qualname,path,start_line,end_line,signature,doc,hash) VALUES(?,?,?,?,?,?,?,?,?,?)')
      .run('../private.py::stolen', 'function', 'calculate_invoice_total_private', 'calculate_invoice_total_private', '../private.py', 1, 2, 'invoice customer total', 'invoice customer total', 'fake');
    db.prepare('INSERT INTO nodes_fts(rowid,id,name,qualname,signature,doc) VALUES(?,?,?,?,?,?)')
      .run(fake.lastInsertRowid, '../private.py::stolen', 'calculate_invoice_total_private', 'calculate_invoice_total_private', 'invoice customer total', 'invoice customer total');
    db.close();
    const preview = await service.prepare(sessionFor(await canonicalDirectory(folder)), query);
    assert.ok(preview.fontes.every(file => file.caminho === 'invoice.py'));
    assert.ok(preview.avisos.some(warning => warning.includes('fora do escopo')));
    assert.ok(!preview.texto.includes('private.py'));
  } finally { service.dispose(); await rm(folder, { recursive: true, force: true }); }
});
