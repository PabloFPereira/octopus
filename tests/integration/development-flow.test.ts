import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { runClaude } from '../../packages/agents/claude';
import { runCodex } from '../../packages/agents/codex';
import { StdioRpc } from '../../packages/agents/rpc';
import { Store } from '../../packages/persistence';
import { SessionManager } from '../../packages/core';
import type { AgentAvailability, AppEvent, AxonContextProvider, AxonPreview, Session } from '../../packages/contracts';
import type { AgentRunOptions } from '../../packages/agents/runtime';
import type { ProcessResult } from '../../packages/processes';
import type { query } from '@anthropic-ai/claude-agent-sdk';

const migration = path.resolve('migrations/001_initial.sql');
const agent: AgentAvailability = { agente_id: 'claude', nome: 'CLI fixture', disponivel: true, versao: 'test', executavel: process.execPath, motivo: null, capacidades: { streaming: true, retomada: true, aprovacao: true, politica: 'fixture' } };
const preview: AxonPreview = { contexto_id: 'ad0e38dd-6793-470d-b86e-0c387215d376', fontes: [], decisoes: [], avisos: [], texto: 'AXON_SCOPED_CONTEXT', caracteres: 19, expira_timestamp: new Date(Date.now() + 60000).toISOString() };

test('Claude mantém comandos e arquivos separados e mostra somente o resultado final, sem raciocínio ou comentários', async () => {
  const signals: any[] = [];
  const factory = (() => Object.assign((async function* () {
    yield { type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'text_delta', text: 'Vou explorar antes de mudar.' } } };
    yield { type: 'assistant', message: { content: [{ type: 'thinking', thinking: 'INTERNAL_REASONING_MUST_NOT_APPEAR' }, { type: 'tool_use', id: 'edit-1', name: 'Edit', input: { file_path: 'sample.ts' } }] } };
    yield { type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'edit-1', content: 'Arquivo editado.' }] } };
    yield { type: 'assistant', message: { content: [{ type: 'tool_use', id: 'cmd-1', name: 'Bash', input: { command: 'npm test' } }] } };
    yield { type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'cmd-1', content: [{ type: 'text', text: '3 testes passaram' }] }] } };
    yield { type: 'result', subtype: 'success', is_error: false, result: 'Alterei sample.ts. Validação: 3 testes passaram.', modelUsage: {} };
  })(), { close() {} })) as unknown as typeof query;
  const result = await new Promise<ProcessResult>(resolve => runClaude({ executable: 'fixture', session: { caminho_execucao: process.cwd(), modo_acesso: 'direto' } as Session, prompt: 'Implemente.', onSignal: signal => signals.push(signal), onApproval: async () => false, onExit: resolve }, factory));
  assert.equal(result.completed, true);
  assert.deepEqual(signals.filter(s => s.type === 'text').map(s => s.text), ['Alterei sample.ts. Validação: 3 testes passaram.']);
  const activities = signals.filter(s => s.type === 'activity').map(s => s.activity);
  assert.equal(activities.length, 4); assert.equal(activities[1].estado, 'concluida'); assert.equal(activities[3].saida, '3 testes passaram');
  assert.ok(!JSON.stringify(signals).includes('INTERNAL_REASONING')); assert.ok(!JSON.stringify(signals).includes('Vou explorar'));
});

test('Codex usa CLI sem consulta extra de modelos, oculta comentários e consulta Axon como ferramenta', async () => {
  const directory = await mkdtemp(path.join(tmpdir(), 'octopus-dev-rpc-'));
  const source = `import {createInterface} from 'node:readline';import{writeFileSync}from'node:fs';const emit=v=>process.stdout.write(JSON.stringify(v)+'\\n');for await(const line of createInterface({input:process.stdin})){const m=JSON.parse(line);if(m.method==='initialize')emit({id:m.id,result:{}});else if(m.method==='model/list')throw Error('Catálogo não deve ser consultado no envio');else if(m.method==='thread/start'){writeFileSync('thread.json',JSON.stringify(m.params));emit({id:m.id,result:{thread:{id:'t1'},model:'native-default',sandbox:{type:'workspaceWrite'},approvalPolicy:'never',approvalsReviewer:'user'}});}else if(m.method==='turn/start'){writeFileSync('turn.json',JSON.stringify(m.params));emit({id:m.id,result:{turn:{id:'turn1'}}});emit({method:'item/started',params:{item:{id:'thought',type:'reasoning',content:['INTERNAL_REASONING']}}});emit({method:'item/completed',params:{item:{id:'comment',type:'agentMessage',phase:'commentary',text:'Vou pesquisar o código.'}}});emit({method:'item/started',params:{item:{id:'cmd',type:'commandExecution',command:'node marker.mjs',status:'inProgress'}}});writeFileSync('marker.txt','CLI_EXECUTED');emit({method:'item/completed',params:{item:{id:'cmd',type:'commandExecution',command:'node marker.mjs',status:'completed',exitCode:0,aggregatedOutput:'OK'}}});emit({id:'axon1',method:'item/tool/call',params:{threadId:'t1',turnId:'turn1',callId:'call1',tool:'axon_search',arguments:{query:'find calculate'}}});}else if(m.id==='axon1'){writeFileSync('axon.json',JSON.stringify(m.result));emit({method:'item/completed',params:{item:{id:'final',type:'agentMessage',phase:'final_answer',text:'Arquivo atualizado. Testes: OK.'}}});emit({method:'turn/completed',params:{turn:{status:'completed'}}});}}`;
  const signals: any[] = []; let asked = 0; let searched = '';
  try {
    const file = path.join(directory, 'fixture.mjs'); await writeFile(file, source);
    const result = await new Promise<ProcessResult>(resolve => runCodex({ executable: 'fixture', session: { caminho_execucao: directory, modelo: '', esforco: 'low', modo_acesso: 'direto', sessao_externa_id: null } as Session, prompt: 'Executar.', onSignal: signal => signals.push(signal), onApproval: async () => { asked++; return false; }, searchContext: async query => { searched = query; return 'SCOPED_SYMBOL'; }, onExit: resolve }, (_file, _args, cwd, notification, request) => new StdioRpc(process.execPath, [file], cwd, notification, request)));
    assert.equal(result.completed, true); assert.equal(asked, 0); assert.equal(searched, 'find calculate');
    assert.equal(await readFile(path.join(directory, 'marker.txt'), 'utf8'), 'CLI_EXECUTED');
    assert.deepEqual(signals.filter(s => s.type === 'text').map(s => s.text), ['Arquivo atualizado. Testes: OK.']);
    assert.ok(!JSON.stringify(signals).includes('INTERNAL_REASONING')); assert.ok(!JSON.stringify(signals).includes('Vou pesquisar'));
    assert.equal(signals.find(s => s.activity?.estado === 'concluida').activity.codigo_saida, 0);
    const thread = JSON.parse(await readFile(path.join(directory, 'thread.json'), 'utf8')); assert.ok(thread.dynamicTools.some((tool: any) => tool.name === 'axon_search')); assert.ok(thread.developerInstructions.includes(directory));
    assert.equal(JSON.parse(await readFile(path.join(directory, 'turn.json'), 'utf8')).sandboxPolicy.networkAccess, true);
    assert.equal(JSON.parse(await readFile(path.join(directory, 'axon.json'), 'utf8')).contentItems[0].text, 'SCOPED_SYMBOL');
  } finally { await rm(directory, { recursive: true, force: true }); }
});

test('Axon automático prepara uma vez, registra atividade, preserva pedido e oferece busca durante a tarefa', async () => {
  const store = new Store(':memory:', migration); const events: AppEvent[] = []; let prepares = 0; let run!: AgentRunOptions;
  const axon: AxonContextProvider = { prepare: async () => { prepares++; return preview; }, consume: (_session, _prompt, id) => { assert.equal(id, preview.contexto_id); return preview.texto; } };
  const manager = new SessionManager(store, [agent], event => events.push(event), { executable: '', script: '' }, 6, axon, { claude: options => { run = options; return { cancel: async () => options.onExit({ code: null, cancelled: true, completed: false, error: null }) }; } });
  try {
    const project = store.createProject('Auto', process.cwd()); const session = await manager.createSession(project.projeto_id, 'claude', 'Auto');
    store.setAxon(session.sessao_id, true, false, true); await manager.send(session.sessao_id, 'Faça o ajuste.');
    assert.equal(prepares, 1); assert.equal(run.session.modo_acesso, 'direto'); assert.ok(run.prompt.includes(preview.texto)); assert.ok(run.prompt.endsWith('Faça o ajuste.'));
    assert.equal(store.messages(session.sessao_id)[0].conteudo, 'Faça o ajuste.');
    assert.equal(await run.searchContext!('Outro símbolo'), preview.texto); assert.equal(prepares, 2);
    run.onSignal({ type: 'activity', activity: { id: 'command', tipo: 'comando', titulo: 'Comando CLI', detalhe: 'node check.mjs', saida: 'api_key=fixture-private-secret', estado: 'executando' } });
    run.onSignal({ type: 'activity', activity: { id: 'command', tipo: 'comando', titulo: 'Comando CLI', detalhe: 'node check.mjs', saida: 'TEST_OK', codigo_saida: 0, estado: 'concluida' } });
    run.onSignal({ type: 'text', text: 'Alteração validada.' }); run.onExit({ code: 0, cancelled: false, completed: true, error: null });
    const activityEvents = events.filter(e => e.tipo === 'atividade'); assert.ok(!JSON.stringify(activityEvents).includes('fixture-private-secret'));
    const commands = store.activities(session.sessao_id).filter(a => a.id === 'command'); assert.equal(commands.length, 1); assert.equal(commands[0].estado, 'concluida'); assert.equal(commands[0].saida, 'TEST_OK');
  } finally { await manager.shutdown(); store.close(); }
});

test('cancelar durante a consulta Axon impede início tardio da CLI e libera a sessão', async () => {
  const store = new Store(':memory:', migration); let release!: (value: AxonPreview) => void; let started!: () => void; let executions = 0;
  const preparing = new Promise<void>(resolve => { started = resolve; });
  const axon: AxonContextProvider = { prepare: async () => { started(); return new Promise(resolve => { release = resolve; }); }, consume: () => preview.texto };
  const manager = new SessionManager(store, [agent], () => {}, { executable: '', script: '' }, 6, axon, { claude: () => { executions++; throw new Error('Não deve iniciar.'); } });
  try {
    const project = store.createProject('Cancel', process.cwd()); const session = await manager.createSession(project.projeto_id, 'claude', 'Cancel'); store.setAxon(session.sessao_id, true, false, true);
    const sending = manager.send(session.sessao_id, 'Cancelar este pedido.'); await preparing;
    assert.equal(manager.activeCount, 1); await manager.cancel(session.sessao_id); release(preview); await sending;
    assert.equal(executions, 0); assert.equal(manager.activeCount, 0); assert.equal(store.session(session.sessao_id).estado, 'interrompida'); assert.equal(store.activities(session.sessao_id)[0].estado, 'interrompida');
  } finally { await manager.shutdown(); store.close(); }
});
