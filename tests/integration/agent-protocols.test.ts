import { test } from 'node:test';
import assert from 'node:assert/strict';
import { access, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { runCodex } from '../../packages/agents/codex';
import { runClaude } from '../../packages/agents/claude';
import { StdioRpc } from '../../packages/agents/rpc';
import type { ProcessResult } from '../../packages/processes';
import type { Session } from '../../packages/contracts';
import type { query } from '@anthropic-ai/claude-agent-sdk';

test('SDK Claude encaminha aprovação e decisão ao callback e não usa aprovação no modo direto', async () => {
  for (const [mode, expected] of [['aprovacao', false], ['direto', true], ['leitura', false]] as const) {
    let asked = 0; let allowed: boolean | undefined; let text = ''; let model = ''; let tokens = 0;
    const factory = ((input: Parameters<typeof query>[0]) => {
      const iterator = (async function* () {
        const decision = input.options!.canUseTool ? await input.options!.canUseTool('Write', { file_path: 'demo.txt' }, { signal: new AbortController().signal } as any) : { behavior: 'allow' };
        allowed = decision?.behavior === 'allow';
        yield { type: 'system', subtype: 'init', session_id: 'test-session', model: 'test-model' };
        yield { type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'text_delta', text: 'Resposta' } } };
        yield { type: 'stream_event', event: { type: 'message_stop' } };
        yield { type: 'result', subtype: 'success', is_error: false, total_cost_usd: 0.01, modelUsage: { 'test-model': { inputTokens: 100, outputTokens: 20, cacheReadInputTokens: 30, cacheCreationInputTokens: 0 } } };
      })();
      return Object.assign(iterator, { close() {} });
    }) as unknown as typeof query;
    const result = await new Promise<ProcessResult>(resolve => runClaude({ executable: 'fixture', session: {
      modo_acesso: mode, modelo: 'haiku', esforco: 'padrao', caminho_execucao: process.cwd(), sessao_externa_id: null,
    } as Session, prompt: 'pedido', onSignal: signal => { if (signal.type === 'text') text += signal.text; if (signal.type === 'model') model = signal.model; if (signal.type === 'usage') tokens = signal.usage.acumulado.total; },
      onApproval: async () => { asked++; return false; }, onExit: resolve }, factory));
    assert.equal(allowed, expected); assert.equal(asked, mode === 'aprovacao' ? 1 : 0);
    assert.equal(text, 'Resposta'); assert.equal(model, 'test-model'); assert.equal(result.completed, true);
    assert.equal(tokens, 150);
  }
});

const fixture = `
import {createInterface} from 'node:readline';
import {writeFileSync} from 'node:fs';
const emit=value=>process.stdout.write(JSON.stringify(value)+'\\n');
let turn;
for await(const line of createInterface({input:process.stdin})){
 const message=JSON.parse(line);
 if(message.method==='initialize')emit({id:message.id,result:{}});
 else if(message.method==='model/list')emit({id:message.id,result:{data:[{id:'fixture-model',model:'fixture-model',displayName:'Modelo',description:'Teste',supportedReasoningEfforts:[{reasoningEffort:'low'}],isDefault:true}],nextCursor:null}});
 else if(message.method==='thread/resume'||message.method==='thread/start'){
  writeFileSync('thread.json',JSON.stringify(message));
  emit({id:message.id,result:{thread:{id:'fixture-thread'},model:'fixture-model',sandbox:{type:process.argv.includes('wrong-policy')?'dangerFullAccess':'workspaceWrite'},approvalPolicy:message.params.approvalPolicy,approvalsReviewer:'user'}});
  emit({method:'thread/tokenUsage/updated',params:{threadId:'fixture-thread',turnId:'old-turn',tokenUsage:{total:{inputTokens:900,outputTokens:99,totalTokens:999}}}});
 } else if(message.method==='turn/start'){
  turn=message.params;writeFileSync('turn.json',JSON.stringify(turn));emit({id:message.id,result:{turn:{id:'turn-1'}}});
  emit({method:'item/started',params:{item:{id:'command-1',type:'commandExecution',command:'create marker'}}});
  emit({id:'approval-1',method:'item/commandExecution/requestApproval',params:{threadId:'fixture-thread',turnId:'turn-1',itemId:'command-1',command:'create marker',availableDecisions:['accept','cancel']}});
 } else if(message.id==='approval-1'){
  writeFileSync('decision.json',JSON.stringify(message));
  if(message.result.decision==='accept')writeFileSync('marker.txt','executed');
  emit({method:'thread/tokenUsage/updated',params:{threadId:'fixture-thread',turnId:'turn-1',tokenUsage:{total:{inputTokens:90,outputTokens:10,cachedInputTokens:30,reasoningOutputTokens:5,totalTokens:100},last:{inputTokens:90,outputTokens:10,totalTokens:100}}}});
  emit({method:'item/agentMessage/delta',params:{itemId:'answer-1',delta:'Resultado'}});
  emit({method:'item/completed',params:{item:{id:'answer-1',type:'agentMessage',text:'Resultado'}}});
  emit({method:'turn/completed',params:{turn:{status:message.result.decision==='accept'?'completed':'interrupted'}}});
 }
}
`;

test('Codex RPC retoma com política explícita, transmite modelo/esforço e respeita aprovação/recusa', async () => {
  for (const allow of [false, true]) {
    const directory = await mkdtemp(path.join(tmpdir(), 'octopus-rpc-'));
    try {
      const script = path.join(directory, 'fixture.mjs'); await writeFile(script, fixture);
      let asked = 0; let text = ''; let tokens = 0; const readings: number[] = [];
      const result = await new Promise<ProcessResult>(resolve => runCodex({ executable: 'fixture', session: {
        caminho_execucao: directory, modelo: 'fixture-model', esforco: 'low', modo_acesso: 'aprovacao', sessao_externa_id: 'saved-thread',
      } as Session, prompt: 'teste', onSignal: signal => { if (signal.type === 'text') text += signal.text; if (signal.type === 'usage') { tokens = signal.usage.acumulado.total; readings.push(tokens); } },
        onApproval: async () => { asked++; return allow; }, onExit: resolve }, (_exe, _args, cwd, notification, request) => new StdioRpc(process.execPath, [script], cwd, notification, request)));
      assert.equal(asked, 1); assert.equal(result.completed, allow); assert.equal(text, allow ? 'Resultado' : '');
      assert.equal(tokens, 100);
      assert.deepEqual(readings, [100]);
      const start = JSON.parse(await readFile(path.join(directory, 'thread.json'), 'utf8'));
      assert.equal(start.method, 'thread/resume'); assert.equal(start.params.threadId, 'saved-thread'); assert.equal(start.params.sandbox, 'workspace-write');
      const turn = JSON.parse(await readFile(path.join(directory, 'turn.json'), 'utf8'));
      assert.equal(turn.effort, 'low'); assert.equal(turn.model, 'fixture-model');
      const decision = JSON.parse(await readFile(path.join(directory, 'decision.json'), 'utf8'));
      assert.equal(decision.result.decision, allow ? 'accept' : 'cancel');
      if (allow) assert.equal(await readFile(path.join(directory, 'marker.txt'), 'utf8'), 'executed');
      else await assert.rejects(access(path.join(directory, 'marker.txt')));
    } finally { await rm(directory, { recursive: true, force: true }); }
  }
});

test('Codex bloqueia tarefa se a política efetiva divergir da solicitada', async () => {
  const directory = await mkdtemp(path.join(tmpdir(), 'octopus-rpc-policy-'));
  try {
    const script = path.join(directory, 'fixture.mjs'); await writeFile(script, fixture);
    const result = await new Promise<ProcessResult>(resolve => runCodex({ executable: 'fixture', session: {
      caminho_execucao: directory, modelo: 'fixture-model', esforco: 'low', modo_acesso: 'aprovacao', sessao_externa_id: null,
    } as Session, prompt: 'teste', onSignal: () => {}, onApproval: async () => { throw new Error('Não deve aprovar.'); }, onExit: resolve },
      (_exe, _args, cwd, notification, request) => new StdioRpc(process.execPath, [script, 'wrong-policy'], cwd, notification, request)));
    assert.equal(result.completed, false); assert.match(result.error!, /política efetiva/);
    await assert.rejects(access(path.join(directory, 'turn.json')));
  } finally { await rm(directory, { recursive: true, force: true }); }
});
