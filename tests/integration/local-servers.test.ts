import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import http from 'node:http';
import net from 'node:net';
import { Store } from '../../packages/persistence';
import { LocalServerManager, probeLocalHttp } from '../../packages/servers';
import { discoverLocalListeners } from '../../packages/servers/inventory';
import { parseServerCommand, serverSpawnCommand } from '../../packages/servers/commands';
import { serverSchemas } from '../../packages/contracts/servers';
import { canonicalDirectory } from '../../packages/security';
import { terminateExternalListener } from '../../packages/servers/terminate';

const migration = path.resolve('migrations/001_initial.sql');
async function freePort(): Promise<number> {
  const socket = net.createServer(); await new Promise<void>(resolve => socket.listen(0, '127.0.0.1', resolve));
  const port = (socket.address() as net.AddressInfo).port; await new Promise<void>(resolve => socket.close(() => resolve())); return port;
}
async function waitFor(predicate: () => Promise<boolean>, timeout = 18000): Promise<void> {
  const end = Date.now() + timeout;
  while (!await predicate()) { if (Date.now() > end) throw new Error('Tempo de teste excedido.'); await new Promise(resolve => setTimeout(resolve, 150)); }
}
const fixture = `import http from 'node:http';import {writeFileSync} from 'node:fs';
const port=Number(process.argv[2]);const server=http.createServer((req,res)=>{console.log('METHOD '+req.method);res.writeHead(200);res.end('OCTOPUS_LOCAL_OK');});
server.listen(port,'127.0.0.1',()=>{writeFileSync('ready.json',JSON.stringify({pid:process.pid,port}));console.log('READY '+port);process.stdout.write('api_');setTimeout(()=>process.stdout.write('key=fixture-secret-value\\n'),30);});
`;

test('servidores validam localhost e argv sem interpretar operadores de shell', () => {
  assert.deepEqual(parseServerCommand('"C:\\Program Files\\nodejs\\node.exe" "server local.mjs" 3000'), ['C:\\Program Files\\nodejs\\node.exe', 'server local.mjs', '3000']);
  assert.deepEqual(parseServerCommand('npm run dev -- --host 127.0.0.1'), ['npm', 'run', 'dev', '--', '--host', '127.0.0.1']);
  assert.throws(() => parseServerCommand('npm run dev && echo injected'), /operadores/);
  assert.throws(() => parseServerCommand('npm run "dev'), /aspas/);
  const fields = { nome: 'Local', projeto_id: 'a7e0a649-1ec0-4fd5-889e-683e8795b79e', caminho_execucao: process.cwd(), comando: 'npm run dev' };
  for (const url of ['http://localhost:3000', 'https://127.0.0.1:8443', 'http://[::1]:8000']) assert.equal(serverSchemas.salvar.safeParse({ ...fields, url }).success, true);
  for (const url of ['http://example.com:3000', 'http://localhost.example.com:3000', 'file:///C:/x', 'http://user:password@localhost:3000']) assert.equal(serverSchemas.salvar.safeParse({ ...fields, url }).success, false);
  if (process.platform === 'win32') assert.throws(() => serverSpawnCommand('C:\\npm.cmd', ['run', 'dev&echo']), /caracteres/);
});

test('checagem HTTP usa HEAD e não segue redirecionamento', async () => {
  let followed = 0; const methods: string[] = [];
  const other = http.createServer((_req, res) => { followed++; res.end('should not follow'); });
  await new Promise<void>(resolve => other.listen(0, '127.0.0.1', resolve));
  const target = http.createServer((req, res) => { methods.push(req.method!); res.writeHead(302, { Location: `http://127.0.0.1:${(other.address() as net.AddressInfo).port}/` }); res.end(); });
  await new Promise<void>(resolve => target.listen(0, '127.0.0.1', resolve));
  try {
    const result = await probeLocalHttp(`http://localhost:${(target.address() as net.AddressInfo).port}/`);
    assert.equal(result.codigo, 302); assert.deepEqual(methods, ['HEAD']); assert.equal(followed, 0);
    assert.equal((await probeLocalHttp('https://example.com')).codigo, null);
  } finally { await Promise.all([new Promise<void>(resolve => target.close(() => resolve())), new Promise<void>(resolve => other.close(() => resolve()))]); }
});

test('porta externa ocupada impede início e nunca pode ser encerrada pelo cadastro', async () => {
  const directory = await mkdtemp(path.join(tmpdir(), 'octopus-external-server-'));
  const store = new Store(':memory:', migration); const external = http.createServer((_req, res) => res.end('external'));
  await new Promise<void>(resolve => external.listen(0, '127.0.0.1', resolve));
  const port = (external.address() as net.AddressInfo).port;
  const manager = new LocalServerManager(store, () => {}, async () => ({ portas: [{ porta: port, pid: process.pid, processo: 'fixture-external', enderecos: ['127.0.0.1'], memoria_bytes: 100, inicio_timestamp: null, servidor_id: null, url: `http://127.0.0.1:${port}`, ancestrais: [] }], aviso: null }));
  try {
    const project = store.createProject('Externo', await canonicalDirectory(directory));
    const server = await manager.save({ nome: 'Cadastro', projeto_id: project.projeto_id, caminho_execucao: project.caminho_diretorio, comando: 'node absent.mjs', url: `http://localhost:${port}` });
    await assert.rejects(manager.start(server.servidor_id), /já está em uso/);
    await assert.rejects(manager.stop(server.servidor_id), /Encerrar em Portas em uso/);
    assert.equal(manager.activeCount, 0); assert.equal((await manager.report()).servidores[0].estado, 'externo');
    assert.equal((await probeLocalHttp(server.url)).codigo, 200);
    await manager.save({ servidor_id: server.servidor_id, nome: 'Atualizado', projeto_id: server.projeto_id, caminho_execucao: server.caminho_execucao, comando: server.comando, url: server.url });
  } finally { await manager.shutdown(); await new Promise<void>(resolve => external.close(() => resolve())); store.close(); await rm(directory, { recursive: true, force: true }); }
});

test('npm em pasta com espaços: inicia, descobre descendente, registra logs, reinicia e encerra somente a árvore própria', { timeout: 90000, skip: process.platform !== 'win32' }, async () => {
  const directory = await mkdtemp(path.join(tmpdir(), 'octopus server test '));
  const database = path.join(directory, 'test.sqlite'); let store = new Store(database, migration);
  const manager = new LocalServerManager(store);
  const port = await freePort();
  try {
    await writeFile(path.join(directory, 'server fixture.mjs'), fixture);
    await writeFile(path.join(directory, 'package.json'), JSON.stringify({ private: true, scripts: { dev: 'node "server fixture.mjs"', start: 'node "server fixture.mjs"' } }));
    const project = store.createProject('Servidor de teste', await canonicalDirectory(directory));
    const suggestions = await manager.suggestions(project.projeto_id, project.caminho_diretorio);
    assert.deepEqual(suggestions.map(item => item.comando), ['npm run dev', 'npm run start']);
    const server = await manager.save({ nome: 'Fixture npm', projeto_id: project.projeto_id, caminho_execucao: project.caminho_diretorio, comando: `npm run dev -- ${port}`, url: `http://localhost:${port}` });
    assert.equal(manager.activeCount, 0); await assert.rejects(readFile(path.join(directory, 'ready.json')));
    const attempts = await Promise.allSettled([manager.start(server.servidor_id), manager.start(server.servidor_id)]);
    assert.equal(attempts.filter(value => value.status === 'fulfilled').length, 1); assert.equal(attempts.filter(value => value.status === 'rejected').length, 1);
    await waitFor(async () => (await probeLocalHttp(server.url)).codigo === 200);
    await assert.rejects(manager.save({ nome: 'Editar ativo', projeto_id: project.projeto_id, caminho_execucao: project.caminho_diretorio, comando: 'node other.mjs', url: server.url, servidor_id: server.servidor_id }), /Pare o servidor/);
    assert.throws(() => manager.remove(server.servidor_id), /Pare o servidor/);
    await waitFor(async () => (await manager.report()).servidores[0].estado === 'online');
    const report = await manager.report(); const child = JSON.parse(await readFile(path.join(directory, 'ready.json'), 'utf8'));
    assert.equal(report.servidores[0].gerenciado, true); assert.equal(report.servidores[0].http?.codigo, 200);
    assert.ok(report.portas.some(row => row.porta === port && row.pid === child.pid && row.servidor_id === server.servidor_id));
    const logs = manager.readLogs(server.servidor_id); assert.match(logs.texto, /READY/); assert.ok(!logs.texto.includes('fixture-secret-value'));
    await manager.restart(server.servidor_id); await waitFor(async () => (await probeLocalHttp(server.url)).codigo === 200);
    assert.notEqual(JSON.parse(await readFile(path.join(directory, 'ready.json'), 'utf8')).pid, child.pid);
    await manager.stop(server.servidor_id); assert.equal(manager.activeCount, 0);
    assert.equal((await probeLocalHttp(server.url)).codigo, null);
    await manager.save({ nome: 'Fixture editada', projeto_id: project.projeto_id, caminho_execucao: project.caminho_diretorio, comando: server.comando, url: server.url, servidor_id: server.servidor_id });
    store.close(); store = new Store(database, migration);
    assert.equal(store.localServers()[0].nome, 'Fixture editada'); assert.equal(new LocalServerManager(store).activeCount, 0);
    assert.equal(store.db.prepare('PRAGMA user_version').get()!.user_version, 7);
  } finally { await manager.shutdown(); store.close(); await rm(directory, { recursive: true, force: true }); }
});

test('servidores recusam pasta fora do projeto antes de cadastrar um comando', async () => {
  const directory = await mkdtemp(path.join(tmpdir(), 'octopus-server-path-')); const store = new Store(':memory:', migration);
  const manager = new LocalServerManager(store);
  try {
    const project = store.createProject('Projeto', await canonicalDirectory(directory));
    await assert.rejects(manager.save({ nome: 'Fora do projeto', projeto_id: project.projeto_id, caminho_execucao: tmpdir(), comando: 'node server.mjs', url: 'http://localhost:4000' }), /dentro do projeto/);
    assert.equal(store.localServers().length, 0);
  } finally { await manager.shutdown(); store.close(); await rm(directory, { recursive: true, force: true }); }
});

test('ferramenta do agente inicia servidor CLI persistente no projeto e valida escopo antes da execução', { timeout: 60000 }, async () => {
  const directory = await mkdtemp(path.join(tmpdir(), 'octopus-agent-server-')); const store = new Store(':memory:', migration);
  const manager = new LocalServerManager(store); const port = await freePort();
  try {
    const project = store.createProject('Servidor do agente', await canonicalDirectory(directory));
    let session = store.createSession(project, 'claude', 'Desenvolver');
    const input = { name: 'App do agente', command: `"${process.execPath}" "server fixture.mjs" ${port}`, url: `http://127.0.0.1:${port}` };
    await assert.rejects(manager.startForSession(session, input), /somente leitura/);
    session = store.configureAgent(session.sessao_id, { modelo: '', esforco: 'padrao', modo_acesso: 'direto' });
    await assert.rejects(manager.startForSession(session, { ...input, url: 'https://example.com' }));
    await assert.rejects(manager.startForSession(session, { ...input, directory: tmpdir() }), /dentro do projeto/);
    assert.equal(store.localServers().length, 0);
    await writeFile(path.join(directory, 'server fixture.mjs'), fixture);
    const result = JSON.parse(await manager.startForSession(session, input));
    assert.equal(result.http.codigo, 200); assert.equal(result.persistente, true); assert.equal(result.estado, 'online');
    const existing = JSON.parse(await manager.startForSession(session, input));
    assert.equal(existing.pid, result.pid); assert.equal(store.localServers().length, 1);
    const restarted = JSON.parse(await manager.startForSession(session, { ...input, restart: true })); assert.notEqual(restarted.pid, result.pid);
    assert.equal((await probeLocalHttp(input.url)).codigo, 200);
    await manager.stop(result.servidor_id); assert.equal((await probeLocalHttp(input.url)).codigo, null);
  } finally { await manager.shutdown(); store.close(); await rm(directory, { recursive: true, force: true }); }
});

test('encerramento exige identidade válida e protege o próprio processo mesmo por chamada direta', { skip: process.platform !== 'win32', timeout: 60000 }, async () => {
  const store = new Store(':memory:', migration); const manager = new LocalServerManager(store);
  const external = http.createServer((_req, res) => res.end('protected test process'));
  await new Promise<void>(resolve => external.listen(0, '127.0.0.1', resolve));
  const port = (external.address() as net.AddressInfo).port;
  try {
    const row = (await manager.report()).portas.find(row => row.pid === process.pid && row.porta === port)!;
    assert.ok(row?.inicio_timestamp); assert.match(row.bloqueio_encerramento!, /Octopus/);
    const target = { pid: row.pid, porta: row.porta, processo: row.processo, inicio_timestamp: row.inicio_timestamp! };
    assert.equal(serverSchemas.encerrar.safeParse({ ...target, pid: 4 }).success, false);
    assert.equal(serverSchemas.encerrar.safeParse({ ...target, inicio_timestamp: null }).success, false);
    assert.equal(serverSchemas.encerrar.safeParse({ ...target, comando: 'taskkill' }).success, false);
    await assert.rejects(manager.terminateListener({ ...target, inicio_timestamp: '2000-01-01T00:00:00.000Z' }), /mudou ou já encerrou/);
    await assert.rejects(manager.terminateListener(target), /Octopus/);
    await assert.rejects(terminateExternalListener(target), /Octopus/);
    assert.equal((await probeLocalHttp(`http://127.0.0.1:${port}`)).codigo, 200);
  } finally { await manager.shutdown(); store.close(); await new Promise<void>(resolve => external.close(() => resolve())); }
});

test('encerramento aguarda um início pendente e impede que ele crie um processo depois', async () => {
  const directory = await mkdtemp(path.join(tmpdir(), 'octopus-server-shutdown-')); const store = new Store(':memory:', migration);
  let finishInventory!: (value: { portas: []; aviso: null }) => void;
  let scanning!: () => void; const scanned = new Promise<void>(resolve => { scanning = resolve; });
  const inventory = new Promise<{ portas: []; aviso: null }>(resolve => { finishInventory = resolve; });
  const manager = new LocalServerManager(store, () => {}, async () => { scanning(); return inventory; });
  try {
    const project = store.createProject('Projeto', await canonicalDirectory(directory));
    const server = await manager.save({ nome: 'Pendente', projeto_id: project.projeto_id, caminho_execucao: project.caminho_diretorio, comando: 'node absent.mjs', url: `http://localhost:${await freePort()}` });
    const started = manager.start(server.servidor_id); const refused = assert.rejects(started, /encerrando/);
    await scanned;
    let finished = false; const shutdown = manager.shutdown().then(() => { finished = true; });
    await new Promise(resolve => setTimeout(resolve, 30)); assert.equal(finished, false);
    finishInventory({ portas: [], aviso: null }); await Promise.all([shutdown, refused]);
    assert.equal(manager.activeCount, 0); assert.equal(manager.readLogs(server.servidor_id).ativo, false);
  } finally { finishInventory({ portas: [], aviso: null }); await manager.shutdown(); store.close(); await rm(directory, { recursive: true, force: true }); }
});
