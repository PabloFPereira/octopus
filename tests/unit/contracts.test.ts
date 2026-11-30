import { test } from 'node:test';
import assert from 'node:assert/strict';
import { schemas } from '../../packages/contracts';
import { normalize } from '../../packages/agents';
import { pathsOverlap, redactDiagnostics } from '../../packages/security';
import type { Session } from '../../packages/contracts';

test('IPC recusa argumentos extras, prompts vazios e identificadores inválidos', () => {
  assert.equal(schemas.enviar.safeParse({ sessao_id: 'injetado', mensagem: 'Oi' }).success, false);
  assert.equal(schemas.projetoCriar.safeParse({ nome: 'Projeto', caminho_diretorio: 'C:\\x', shell: 'cmd' }).success, false);
  assert.equal(schemas.enviar.safeParse({ sessao_id: 'a7e0a649-1ec0-4fd5-889e-683e8795b79e', mensagem: '  ' }).success, false);
});
test('só eventos estruturados de término indicam sucesso', () => {
  assert.deepEqual(normalize('codex', { type: 'turn.completed', usage: {} }), [{ type: 'result', success: true }]);
  assert.deepEqual(normalize('codex', { type: 'item.completed', item: { type: 'command_execution', aggregated_output: 'concluído' } }), []);
  assert.deepEqual(normalize('claude', { type: 'assistant', message: { content: [{ type: 'text', text: 'done' }] } }), []);
  assert.equal(normalize('claude', { type: 'result', subtype: 'error_max_turns', is_error: true })[0].type, 'result');
  assert.deepEqual(normalize('simulado', { type: 'silence' }), []);
});
test('configuração IPC recusa modelos que possam ser interpretados como flags e campos privilegiados', () => {
  const settings = { sessao_id: 'a7e0a649-1ec0-4fd5-889e-683e8795b79e', modelo: 'haiku', esforco: 'padrao', modo_acesso: 'aprovacao' };
  assert.equal(schemas.agenteConfigurar.safeParse({ ...settings, modelo: '--dangerously-skip-permissions' }).success, false);
  assert.equal(schemas.agenteConfigurar.safeParse({ ...settings, executavel: 'cmd.exe' }).success, false);
  assert.equal(schemas.agenteConfigurar.safeParse({ ...settings, modo_acesso: 'bypass' }).success, false);
  assert.equal(schemas.agenteConfigurar.safeParse(settings).success, true);
});
test('reservas de diretórios incluem ancestrais e não confundem prefixos', () => {
  assert.ok(pathsOverlap(process.cwd(), process.cwd() + '/sub'));
  assert.ok(!pathsOverlap(process.cwd() + '/app', process.cwd() + '/app-other'));
});
test('diagnósticos removem padrões conhecidos de credenciais', () => {
  const redacted = redactDiagnostics('api_key=verysecret authorization: Bearer abc123 sk-123456789012 ghp_abcdef12345');
  for (const secret of ['verysecret', 'abc123', 'sk-123456789012', 'ghp_abcdef12345']) assert.ok(!redacted.includes(secret));
});
