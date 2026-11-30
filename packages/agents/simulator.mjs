// Real child process used by the deterministic adapter. Never evaluates the prompt.
let input = '';
process.stdin.setEncoding('utf8');
for await (const chunk of process.stdin) input += chunk;
const output = [
  'Esta é uma execução de demonstração do Octopus.\n\n',
  'A mensagem foi recebida em um processo independente, associado somente a esta sessão. ',
  'O streaming, o cancelamento e o histórico usam o mesmo supervisor dos agentes reais.\n\n',
  'Nenhum arquivo foi alterado e nenhum provedor de IA foi chamado. ',
  'Para trabalhar com um agente real, crie uma sessão de Codex ou Claude Code.\n',
];
for (const text of output) {
  await new Promise(resolve => setTimeout(resolve, 280));
  process.stdout.write(JSON.stringify({ type: 'delta', text }) + '\n');
}
process.stdout.write(JSON.stringify({ type: 'done' }) + '\n');
