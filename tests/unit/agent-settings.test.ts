import { test } from 'node:test';
import assert from 'node:assert/strict';
import { claudeOptions } from '../../packages/agents/claude';
import { codexPolicy } from '../../packages/agents/codex';
import { normalize } from '../../packages/agents';
import { schemas, type Session } from '../../packages/contracts';

test('configuração do Claude aplica modelo/esforço e distingue leitura, aprovação e execução direta', () => {
  const session = { caminho_execucao: process.cwd(), modelo: 'sonnet', esforco: 'low', modo_acesso: 'aprovacao', sessao_externa_id: 'native-session' } as Session;
  const ask = claudeOptions('claude.exe', session);
  assert.equal(ask.model, 'sonnet'); assert.equal(ask.effort, 'low'); assert.equal(ask.resume, 'native-session');
  assert.equal(ask.permissionMode, 'default'); assert.deepEqual(ask.tools, { type: 'preset', preset: 'claude_code' });
  assert.deepEqual(ask.settingSources, ['project']); assert.ok(!('safe-mode' in ask.extraArgs!));
  assert.deepEqual((ask.settings as any).permissions.ask, ['Edit','Write','Bash']);
  const reading = claudeOptions('claude.exe', { ...session, modo_acesso: 'leitura' });
  assert.deepEqual(reading.tools, ['Read','Glob','Grep']); assert.equal(reading.permissionMode, 'dontAsk');
  const direct = claudeOptions('claude.exe', { ...session, modo_acesso: 'direto' });
  assert.equal(direct.permissionMode, 'bypassPermissions'); assert.equal(direct.allowDangerouslySkipPermissions, true);
});
test('Codex mantém sandbox e revisão pelo usuário nas políticas de escrita', () => {
  assert.deepEqual(codexPolicy({ modo_acesso: 'aprovacao' } as Session), { sandbox: 'workspace-write', approvalPolicy: 'untrusted', approvalsReviewer: 'user' });
  assert.equal(codexPolicy({ modo_acesso: 'direto' } as Session).approvalPolicy, 'never');
  assert.equal(codexPolicy({ modo_acesso: 'leitura' } as Session).sandbox, 'read-only');
});
test('protocolo identifica modelo efetivo e separa mensagens de progresso sem alterar código', () => {
  assert.deepEqual(normalize('claude', { type: 'system', subtype: 'init', session_id: 'session', model: 'claude-example' }), [{ type:'native', id:'session' }, { type:'model', model:'claude-example' }]);
  assert.deepEqual(normalize('claude', { type:'stream_event', event:{ type:'message_stop' } }), [{ type:'text', text:'\n\n' }]);
  assert.equal(schemas.agenteConfigurar.safeParse({ sessao_id:'f42a97da-cb6b-4c24-aaf7-fbfe79122af5', modelo:'--bad\ncommand', esforco:'low',modo_acesso:'direto' }).success, false);
});
