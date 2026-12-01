import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, mkdir, writeFile, readFile, rm } from 'node:fs/promises';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { Store } from '../../packages/persistence';
import { WorkspaceManager } from '../../packages/workspaces';
import { SessionManager } from '../../packages/core';
import type { AgentAvailability } from '../../packages/contracts';
import type { IntegrationJob } from '../../packages/contracts/workspaces';
import { gitStatus } from '../../packages/git';
import { LocalServerManager,probeLocalHttp } from '../../packages/servers';
import net from 'node:net';

const exec = promisify(execFile);
const git = async (cwd: string,...args: string[]) => (await exec('git',['-c','core.hooksPath=','-c','commit.gpgsign=false','-c','user.name=Fixture','-c','user.email=fixture@localhost',...args],{ cwd,windowsHide: true,timeout: 15000 })).stdout.trim();
const check = 'node check.cjs';
async function fixture() {
  const temp = await mkdtemp(path.join(tmpdir(),'octopus-workspaces-'));
  const root = path.join(temp,'project'); const data = path.join(temp,'data'); await mkdir(root); await mkdir(data);
  await git(root,'init','-b','main');
  await git(root,'config','core.autocrlf','false');
  await writeFile(path.join(root,'value.txt'),'base\n');
  await writeFile(path.join(root,'check.cjs'),"const fs=require('node:fs'); if(fs.existsSync('FAIL')) process.exit(7); console.log('VALIDATION_OK');\n");
  await git(root,'add','.'); await git(root,'commit','-m','initial');
  const store = new Store(path.join(data,'test.sqlite'),path.resolve('migrations/001_initial.sql'));
  const project = store.createProject('Fixture',root);
  const sessions = [0,1,2].map(index => {
    const session = store.createSession(project,'claude',`Agent ${index}`);
    return store.configureAgent(session.sessao_id,{ modelo: 'haiku',esforco: 'low',modo_acesso: 'direto' });
  });
  const manager = new WorkspaceManager(store,data);
  manager.configure(sessions[0].sessao_id,[check]);
  const cleanup = async () => { await manager.shutdown(); store.close(); assert.ok(path.resolve(temp).startsWith(path.resolve(tmpdir()) + path.sep)); await rm(temp,{ recursive: true,force: true }); };
  return { temp,root,data,store,project,sessions,manager,cleanup };
}
async function wait(f: Awaited<ReturnType<typeof fixture>>,id: string,states: string[]) {
  const deadline = Date.now() + 30000;
  while (Date.now() < deadline) { const job = f.store.integration(id); if (states.includes(job.estado)) return job; if (job.estado === 'falhou' && !states.includes('falhou')) assert.fail(job.erro ?? 'Integration failed'); await new Promise(resolve => setTimeout(resolve,30)); }
  assert.fail(`Timeout: ${JSON.stringify(f.store.integration(id))}`);
}
async function idle(f: Awaited<ReturnType<typeof fixture>>) { const end = Date.now() + 30000; while (f.manager.activeCount && Date.now() < end) await new Promise(resolve => setTimeout(resolve,20)); assert.equal(f.manager.activeCount,0); }

test('worktrees exclusivos permitem edições simultâneas e mantêm o original intacto, incluindo sessões retomadas',async () => {
  const f = await fixture();
  try {
    f.store.setExternalId(f.sessions[0].sessao_id,'old-native-session');
    const [one,two] = await Promise.all(f.sessions.slice(0,2).map(session => f.manager.acquire(session)));
    assert.notEqual(one.session.caminho_execucao,two.session.caminho_execucao);
    assert.notEqual(one.session.ambiente!.branch,two.session.ambiente!.branch);
    assert.equal(one.session.sessao_externa_id,null);
    await Promise.all([writeFile(path.join(one.session.caminho_execucao,'value.txt'),'one\n'),writeFile(path.join(two.session.caminho_execucao,'value.txt'),'two\n')]);
    assert.equal(await readFile(path.join(f.root,'value.txt'),'utf8'),'base\n');
    assert.equal(await readFile(path.join(one.session.caminho_execucao,'value.txt'),'utf8'),'one\n');
    await assert.rejects(f.manager.acquire(one.session),/execução|integração/);
    one.release(); two.release();
    const resumed = await f.manager.acquire(one.session); assert.equal(resumed.session.caminho_execucao,one.session.caminho_execucao); resumed.release();
    assert.equal(await git(f.root,'status','--porcelain'),'');
  } finally { await f.cleanup(); }
});

test('SessionManager entrega worktrees próprios às CLIs e libera reservas ao concluir ou cancelar',async () => {
  const f = await fixture();
  const agent: AgentAvailability = { agente_id: 'claude',nome:'Fixture',disponivel:true,versao:'fixture',executavel:process.execPath,motivo:null,capacidades:{streaming:true,retomada:true,aprovacao:true,politica:'fixture'} };
  const pending = new Map<string,() => void>(); const directories: string[] = [];
  const core = new SessionManager(f.store,[agent],() => {},{ executable: process.execPath,script: '' },6,undefined,{ claude: options => {
    directories.push(options.session.caminho_execucao);
    const finish = () => { options.onSignal({ type: 'text',text: 'OK' }); options.onExit({ code:0,completed:true,cancelled:false,error:null }); };
    pending.set(options.session.sessao_id,finish); return { cancel: async () => options.onExit({code:0,completed:false,cancelled:true,error:null}) };
  } },undefined,f.manager);
  try {
    await Promise.all(f.sessions.slice(0,2).map(session => core.send(session.sessao_id,'Altere o código.')));
    assert.equal(core.activeCount,2); assert.notEqual(directories[0],directories[1]);
    pending.get(f.sessions[0].sessao_id)!(); await core.cancel(f.sessions[1].sessao_id); assert.equal(core.activeCount,0);
    const lease = await f.manager.acquire(f.store.session(f.sessions[0].sessao_id)); lease.release();
  } finally { await core.shutdown(); await f.cleanup(); }
});

test('fila integra uma alteração por vez, testa a combinação atualizada e exige revisão antes de aplicar',async () => {
  const f = await fixture();
  try {
    const [a,b] = await Promise.all(f.sessions.slice(0,2).map(session => f.manager.prepare(session.sessao_id)));
    await writeFile(path.join(a.caminho_execucao,'a.txt'),'A\n'); await writeFile(path.join(b.caminho_execucao,'b.txt'),'B\n');
    await mkdir(path.join(a.caminho_execucao,'.axon')); await writeFile(path.join(a.caminho_execucao,'.axon','axon.db'),'private local index');
    const first = await f.manager.enqueue(a.sessao_id); const second = await f.manager.enqueue(b.sessao_id);
    let review = await wait(f,first.integracao_id,['revisao']); await idle(f);
    assert.match(review.logs,/VALIDATION_OK/); assert.equal(f.store.integration(second.integracao_id).estado,'aguardando');
    assert.equal(await git(f.root,'status','--porcelain'),'');
    assert.equal(await git(a.caminho_execucao,'ls-files','.axon'),'');
    assert.match((await gitStatus(a.caminho_execucao,'main')).diff,/a\.txt/);
    await assert.rejects(f.manager.acquire(a),/pendente/);
    await assert.rejects(f.manager.approve(second.integracao_id),/primeira/);
    await f.manager.approve(first.integracao_id);
    review = await wait(f,second.integracao_id,['revisao']); await idle(f);
    assert.equal(await readFile(path.join(review.caminho_candidato!,'a.txt'),'utf8'),'A\n');
    assert.equal(await readFile(path.join(f.root,'a.txt'),'utf8'),'A\n');
    await assert.rejects(readFile(path.join(f.root,'b.txt')));
    await f.manager.approve(second.integracao_id);
    assert.equal(await readFile(path.join(f.root,'b.txt'),'utf8'),'B\n'); assert.equal(await git(f.root,'status','--porcelain'),'');
  } finally { await f.cleanup(); }
});

test('conflitos param no candidato; resolução humana é testada novamente e nenhuma versão é sobrescrita no destino',async () => {
  const f = await fixture();
  try {
    const a = await f.manager.prepare(f.sessions[0].sessao_id);
    await writeFile(path.join(a.caminho_execucao,'value.txt'),'agent\n');
    await writeFile(path.join(f.root,'value.txt'),'human\n'); await git(f.root,'add','.'); await git(f.root,'commit','-m','human changed value');
    const job = await f.manager.enqueue(a.sessao_id); const conflict = await wait(f,job.integracao_id,['conflito']); await idle(f);
    assert.deepEqual(conflict.conflitos,['value.txt']); assert.equal(await readFile(path.join(f.root,'value.txt'),'utf8'),'human\n');
    assert.match((await f.manager.conflict(job.integracao_id,'value.txt')).conteudo!,/<<<<<<<|=======/);
    await assert.rejects(f.manager.resolve(job.integracao_id,'../outside','manual','bad'),/conflito/);
    await assert.rejects(f.manager.resolve(job.integracao_id,'value.txt','manual','<<<<<<< HEAD\nbad'),/marcadores/);
    await f.manager.resolve(job.integracao_id,'value.txt','manual','human + agent\n');
    await f.manager.validateResolution(job.integracao_id); await wait(f,job.integracao_id,['revisao']); await idle(f);
    assert.equal(await readFile(path.join(f.root,'value.txt'),'utf8'),'human\n');
    await f.manager.approve(job.integracao_id); assert.equal(await readFile(path.join(f.root,'value.txt'),'utf8'),'human + agent\n');
  } finally { await f.cleanup(); }
});

test('destino avançado invalida aprovação e força nova combinação e validação',async () => {
  const f = await fixture();
  try {
    const a = await f.manager.prepare(f.sessions[0].sessao_id); await writeFile(path.join(a.caminho_execucao,'new.txt'),'agent\n');
    const job = await f.manager.enqueue(a.sessao_id); const previous = await wait(f,job.integracao_id,['revisao']); await idle(f);
    await writeFile(path.join(f.root,'human.txt'),'later\n'); await git(f.root,'add','.'); await git(f.root,'commit','-m','advanced');
    await f.manager.approve(job.integracao_id);
    const rebuilt = await wait(f,job.integracao_id,['revisao']); await idle(f);
    assert.notEqual(rebuilt.destino_sha,previous.destino_sha); assert.equal(rebuilt.tentativas.length,2);
    await assert.rejects(readFile(path.join(f.root,'new.txt')));
    await f.manager.approve(job.integracao_id); assert.equal(await readFile(path.join(f.root,'human.txt'),'utf8'),'later\n');
  } finally { await f.cleanup(); }
});

test('validação que falha bloqueia a fila e não altera o destino; cancelamento libera a sessão',async () => {
  const f = await fixture();
  try {
    const a = await f.manager.prepare(f.sessions[0].sessao_id); await writeFile(path.join(a.caminho_execucao,'FAIL'),'fail\n');
    const head = await git(f.root,'rev-parse','HEAD'); const job = await f.manager.enqueue(a.sessao_id);
    const failed = await wait(f,job.integracao_id,['falhou']); await idle(f); assert.match(failed.erro!,/saída 7/);
    assert.equal(await git(f.root,'rev-parse','HEAD'),head); await assert.rejects(f.manager.approve(job.integracao_id),/validada/);
    await f.manager.cancel(job.integracao_id); const lease = await f.manager.acquire(a); lease.release();
    assert.equal(f.store.integration(job.integracao_id).estado,'cancelada');
  } finally { await f.cleanup(); }
});

test('mudanças locais do destino e alterações posteriores ao snapshot impedem integração',async () => {
  const f = await fixture();
  try {
    await writeFile(path.join(f.root,'value.txt'),'uncommitted\n');
    await assert.rejects(f.manager.prepare(f.sessions[0].sessao_id),/alterações locais/);
    await git(f.root,'add','.'); await git(f.root,'commit','-m','preserve changes');
    const a = await f.manager.prepare(f.sessions[0].sessao_id); await writeFile(path.join(a.caminho_execucao,'new.txt'),'new\n');
    const job = await f.manager.enqueue(a.sessao_id); await wait(f,job.integracao_id,['revisao']); await idle(f);
    await writeFile(path.join(f.root,'value.txt'),'local change\n');
    await assert.rejects(f.manager.approve(job.integracao_id),/alterações locais/);
    assert.equal(await readFile(path.join(f.root,'value.txt'),'utf8'),'local change\n');
    await writeFile(path.join(a.caminho_execucao,'new.txt'),'external change\n');
    await assert.rejects(f.manager.approve(job.integracao_id),/snapshot/);
    await f.manager.cancel(job.integracao_id);
  } finally { await f.cleanup(); }
});

test('pastas sem Git e pastas sobrepostas recebem exclusão mútua em vez de isolamento falso',async () => {
  const f = await fixture();
  try {
    const plain = path.join(f.temp,'plain'); const child = path.join(plain,'child'); await mkdir(child,{ recursive: true });
    const p = f.store.createProject('plain',plain); const sub = f.store.createProject('child',child);
    const a = f.store.createSession(p,'claude','plain'); const b = f.store.createSession(sub,'claude','nested');
    const lease = await f.manager.acquire(a); assert.equal(lease.session.ambiente?.modo,'compartilhado');
    await assert.rejects(f.manager.acquire(b),/Outro agente/); lease.release();
    const next = await f.manager.acquire(b); next.release();
  } finally { await f.cleanup(); }
});

test('cancelar testes em execução encerra a árvore de processos e não ressuscita um job cancelado',async () => {
  const f = await fixture();
  try {
    const a = await f.manager.prepare(f.sessions[0].sessao_id); await writeFile(path.join(a.caminho_execucao,'new.txt'),'new\n');
    f.manager.configure(a.sessao_id,['node -e "console.log(\'STARTED\'); setInterval(()=>{},1000)"']);
    const job = await f.manager.enqueue(a.sessao_id); await wait(f,job.integracao_id,['validando']);
    const end = Date.now() + 10000; while (!f.store.integration(job.integracao_id).logs.includes('STARTED') && Date.now() < end) await new Promise(resolve => setTimeout(resolve,25));
    await f.manager.cancel(job.integracao_id); await idle(f);
    assert.equal(f.store.integration(job.integracao_id).estado,'cancelada'); assert.equal(await git(f.root,'status','--porcelain'),'');
  } finally { await f.cleanup(); }
});

test('reabertura restaura fila sem executar comandos e detecta integração já aplicada antes de uma queda',async () => {
  const f = await fixture();
  try {
    const a = await f.manager.prepare(f.sessions[0].sessao_id); await writeFile(path.join(a.caminho_execucao,'new.txt'),'new\n');
    const job = await f.manager.enqueue(a.sessao_id); const review = await wait(f,job.integracao_id,['revisao']); await idle(f);
    review.estado = 'validando'; f.store.saveIntegration(review);
    const restored = new WorkspaceManager(f.store,f.data); await restored.reconcile();
    assert.equal(f.store.integration(job.integracao_id).estado,'interrompida');
    await git(f.root,'merge','--ff-only',review.candidato_sha!); review.estado = 'integrando'; f.store.saveIntegration(review);
    await restored.reconcile(); assert.equal(f.store.integration(job.integracao_id).estado,'integrada'); await restored.shutdown();
  } finally { await f.cleanup(); }
});

test('candidato alterado depois da validação não pode ser aprovado',async () => {
  const f = await fixture();
  try {
    const a = await f.manager.prepare(f.sessions[0].sessao_id); await writeFile(path.join(a.caminho_execucao,'new.txt'),'new\n');
    const job = await f.manager.enqueue(a.sessao_id); const review = await wait(f,job.integracao_id,['revisao']); await idle(f);
    await writeFile(path.join(review.caminho_candidato!,'value.txt'),'unvalidated\n');
    await assert.rejects(f.manager.approve(job.integracao_id),/candidato mudou/);
    assert.equal(await readFile(path.join(f.root,'value.txt'),'utf8'),'base\n');
    await f.manager.cancel(job.integracao_id);
  } finally { await f.cleanup(); }
});

test('validação que altera código não recebe aprovação; nova tentativa usa a configuração revisada',async () => {
  const f = await fixture();
  try {
    const a = await f.manager.prepare(f.sessions[0].sessao_id); await writeFile(path.join(a.caminho_execucao,'new.txt'),'new\n');
    f.manager.configure(a.sessao_id,['node -e "require(\'node:fs\').writeFileSync(\'value.txt\',\'unexpected\')"']);
    const job = await f.manager.enqueue(a.sessao_id); const failed = await wait(f,job.integracao_id,['falhou']); await idle(f);
    assert.match(failed.erro!,/modificou/);
    f.manager.configure(a.sessao_id,[check]); await f.manager.retry(job.integracao_id);
    const review = await wait(f,job.integracao_id,['revisao']); await idle(f); assert.deepEqual(review.comandos,[check]); assert.equal(review.tentativas.length,2);
    await f.manager.cancel(job.integracao_id);
  } finally { await f.cleanup(); }
});

test('resolução escolhida pelo usuário respeita remoção no destino',async () => {
  const f = await fixture();
  try {
    const a = await f.manager.prepare(f.sessions[0].sessao_id); await writeFile(path.join(a.caminho_execucao,'value.txt'),'agent\n');
    await git(f.root,'rm','value.txt'); await git(f.root,'commit','-m','intentional deletion');
    const job = await f.manager.enqueue(a.sessao_id); await wait(f,job.integracao_id,['conflito']); await idle(f);
    await f.manager.resolve(job.integracao_id,'value.txt','destino');
    await f.manager.validateResolution(job.integracao_id); await wait(f,job.integracao_id,['revisao']); await idle(f);
    await f.manager.approve(job.integracao_id); await assert.rejects(readFile(path.join(f.root,'value.txt')));
  } finally { await f.cleanup(); }
});

test('projetos em subpastas do mesmo repositório usam a mesma fila e validam na subpasta correta',async () => {
  const f = await fixture();
  try {
    const sub = path.join(f.root,'apps','a'); await mkdir(sub,{ recursive:true }); await writeFile(path.join(sub,'app.txt'),'app\n');
    await git(f.root,'add','.'); await git(f.root,'commit','-m','monorepo app');
    const project = f.store.createProject('Subproject',sub); const session = f.store.createSession(project,'claude','Subagent');
    f.store.configureAgent(session.sessao_id,{modelo:'',esforco:'padrao',modo_acesso:'direto'});
    const a = await f.manager.prepare(session.sessao_id); assert.ok(a.caminho_execucao.endsWith(path.join('apps','a')));
    const b = await f.manager.prepare(f.sessions[0].sessao_id); assert.equal(a.ambiente!.git_comum,b.ambiente!.git_comum);
    f.manager.configure(a.sessao_id,['node -e "if(!require(\'node:fs\').existsSync(\'app.txt\')) process.exit(5); console.log(\'SUBPROJECT_OK\')"']);
    await writeFile(path.join(a.caminho_execucao,'app.txt'),'changed\n');
    const job = await f.manager.enqueue(a.sessao_id); const review = await wait(f,job.integracao_id,['revisao']); await idle(f);
    assert.match(review.logs,/SUBPROJECT_OK/); assert.equal((await f.manager.report(b.sessao_id)).integracoes[0].integracao_id,job.integracao_id);
    await f.manager.approve(job.integracao_id); assert.equal(await readFile(path.join(sub,'app.txt'),'utf8'),'changed\n');
  } finally { await f.cleanup(); }
});

test('preparação pode recuperar a branch reservada quando um add anterior não terminou o checkout',async () => {
  const f = await fixture();
  try {
    const session = f.sessions[0]; const branch = `octopus/${session.sessao_id}`;
    await git(f.root,'branch',branch);
    const prepared = await f.manager.prepare(session.sessao_id);
    assert.equal(prepared.ambiente!.branch,branch);
    assert.equal(await git(prepared.caminho_execucao,'branch','--show-current'),branch);
  } finally { await f.cleanup(); }
});

test('integração recusa o destino quando um agente mantém uma reserva na pasta ancestral',async () => {
  const f = await fixture();
  try {
    const a = await f.manager.prepare(f.sessions[0].sessao_id); await writeFile(path.join(a.caminho_execucao,'new.txt'),'new\n');
    const job = await f.manager.enqueue(a.sessao_id); await wait(f,job.integracao_id,['revisao']); await idle(f);
    const ancestor = f.store.createProject('Ancestor',f.temp); const session = f.store.createSession(ancestor,'claude','Shared agent');
    const lease = await f.manager.acquire(session);
    try { await assert.rejects(f.manager.approve(job.integracao_id),/pasta original/); } finally { lease.release(); }
    await f.manager.approve(job.integracao_id); assert.equal(f.store.integration(job.integracao_id).estado,'integrada');
  } finally { await f.cleanup(); }
});

test('servidor da sessão usa o worktree registrado e não pode reiniciar servidor de outro ambiente',async () => {
  const f = await fixture(); const servers = new LocalServerManager(f.store,() => {},async () => ({portas:[],aviso:'fixture'}));
  try {
    const a = await f.manager.prepare(f.sessions[0].sessao_id); const b = await f.manager.prepare(f.sessions[1].sessao_id);
    const reserve = net.createServer(); await new Promise<void>(resolve => reserve.listen(0,'127.0.0.1',resolve)); const port = (reserve.address() as net.AddressInfo).port; await new Promise<void>(resolve => reserve.close(() => resolve()));
    await writeFile(path.join(a.caminho_execucao,'server.cjs'),`require('node:http').createServer((q,r)=>r.end('WORKTREE_OK')).listen(${port},'127.0.0.1');`);
    const input = { name:'Worktree server',command:'node server.cjs',url:`http://127.0.0.1:${port}` };
    const result = JSON.parse(await servers.startForSession(a,input)); assert.equal(result.http.codigo,200);
    await assert.rejects(servers.startForSession(b,{...input,restart:true}),/outro ambiente/);
    await assert.rejects(servers.startForSession(b,{...input,url:'http://127.0.0.1:39871',directory:a.caminho_execucao}),/própria sessão/);
    assert.equal((await probeLocalHttp(input.url)).codigo,200);
  } finally { await servers.shutdown(); await f.cleanup(); }
});
