import { createServer } from 'vite';
import { spawn } from 'node:child_process';
import electron from 'electron';
import { buildDesktop } from './build.mjs';

let server;
try {
  console.log('[Octopus] Compilando o aplicativo desktop…');
  await buildDesktop();
  server = await createServer();
  await server.listen();
  console.log('[Octopus] Interface de desenvolvimento pronta.');
  server.printUrls();
  const env = { ...process.env, OCTOPUS_DEV_URL: 'http://127.0.0.1:5173' };
  delete env.ELECTRON_RUN_AS_NODE;
  console.log('[Octopus] Abrindo a janela desktop…');
  // This is the interactive app, so Windows must not receive SW_HIDE at startup.
  const child = spawn(electron, ['.'], { stdio: 'inherit', env, windowsHide: false });
  child.on('error', async error => {
    console.error('[Octopus] Não foi possível abrir o Electron:', error.message);
    await server.close();
    process.exitCode = 1;
  });
  child.on('exit', async (code) => {
    console.log(`[Octopus] Aplicativo encerrado (código ${code ?? 'indisponível'}).`);
    await server.close();
    process.exitCode = code ?? 1;
  });
  process.on('SIGINT', () => child.kill());
  process.on('SIGTERM', () => child.kill());
} catch (error) {
  console.error('[Octopus] Falha na inicialização:', error instanceof Error ? error.message : error);
  await server?.close();
  process.exitCode = 1;
}
