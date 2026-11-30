import { test, expect, _electron as electron, type ElectronApplication } from '@playwright/test';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { tmpdir } from 'node:os';
import net from 'node:net';
import { spawn } from 'node:child_process';
import http from 'node:http';
import { Store } from '../../packages/persistence';

test('localhost: cadastro, início, porta/PID, logs, reinício, parada e persistência sem autoexecução', async () => {
  test.setTimeout(90000);
  const folder = await mkdtemp(path.join(tmpdir(), 'octopus localhost ui '));
  const userData = path.join(folder, 'data'); await mkdir(userData);
  const reserve = net.createServer(); await new Promise<void>(resolve => reserve.listen(0, '127.0.0.1', resolve));
  const port = (reserve.address() as net.AddressInfo).port; await new Promise<void>(resolve => reserve.close(() => resolve()));
  const script = `import http from 'node:http';import {writeFileSync} from 'node:fs';const port=Number(process.argv[2]);http.createServer((req,res)=>{console.log('METHOD '+req.method);res.end('OCTOPUS_UI_SERVER_OK');}).listen(port,'127.0.0.1',()=>{writeFileSync('ready.json',JSON.stringify({pid:process.pid,port}));console.log('READY '+port);});`;
  await writeFile(path.join(folder, 'local server.mjs'), script);
  await writeFile(path.join(folder, 'package.json'), JSON.stringify({ private: true, scripts: { dev: 'node "local server.mjs"' } }));
  const store = new Store(path.join(userData, 'octopus.sqlite'), path.resolve('migrations/001_initial.sql'));
  store.createProject('App local de teste', folder); store.close();
  const env = Object.fromEntries(Object.entries({ ...process.env, OCTOPUS_DATA_DIR: userData }).filter((entry): entry is [string, string] => entry[1] !== undefined));
  delete env.ELECTRON_RUN_AS_NODE; delete env.OCTOPUS_DEV_URL;
  const launch = () => electron.launch({ args: [path.resolve('dist/main/index.js')], env });
  let app: ElectronApplication | undefined; let registeredId: string | undefined;
  try {
    app = await launch(); let page = await app.firstWindow();
    await page.getByRole('button', { name: 'Servidores locais', exact: true }).click();
    await expect(page.getByRole('dialog', { name: 'Servidores locais', exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Adicionar servidor', exact: true }).click();
    await page.getByLabel('Nome do servidor').fill('Escala · desenvolvimento');
    await page.getByLabel('URL local').fill(`http://localhost:${port}`);
    await page.getByRole('button', { name: 'Buscar comandos do projeto', exact: true }).click();
    await page.getByRole('button', { name: 'npm run dev', exact: true }).click();
    await expect(page.getByLabel('Comando de início')).toHaveValue('npm run dev');
    await page.getByLabel('Comando de início').fill(`npm run dev -- ${port}`);
    await page.getByRole('button', { name: 'Salvar servidor', exact: true }).click();
    const card = page.getByRole('article', { name: 'Servidor Escala · desenvolvimento', exact: true });
    await expect(card).toBeVisible({ timeout: 20000 });
    await expect(card.getByText('Parado', { exact: true })).toBeVisible();
    await assertNotCreated(path.join(folder, 'ready.json'));
    registeredId = (await page.evaluate(() => window.octopus.servidoresLocais())).servidores[0].servidor_id;
    await card.getByRole('button', { name: 'Iniciar', exact: true }).click();
    await expect(card.getByText('Em escuta', { exact: true })).toBeVisible({ timeout: 25000 });
    await expect(card.getByText(/HTTP 200/)).toBeVisible();
    const first = (await page.evaluate(() => window.octopus.servidoresLocais())).servidores[0];
    expect(first.gerenciado).toBe(true); expect(first.pid).toBeGreaterThan(0);
    await card.getByRole('button', { name: 'Logs', exact: true }).click();
    await expect(page.getByLabel('Logs do servidor')).toContainText('READY');
    await page.screenshot({ path: 'test-results/local-servers-running.png' });
    await page.getByRole('tab', { name: /Portas em uso/ }).click();
    await page.getByLabel('Buscar servidores e portas').fill(String(port));
    const row = page.locator('.server-port-table tbody tr').filter({ has: page.locator('td>strong', { hasText: new RegExp(`^${port}$`) }) });
    await expect(row).toBeVisible(); await expect(row.getByText('Octopus', { exact: true })).toBeVisible();
    await page.screenshot({ path: 'test-results/local-servers-ports.png' });
    await page.getByLabel('Buscar servidores e portas').fill('');
    await page.getByRole('tab', { name: /Meus servidores/ }).click();
    await card.getByRole('button', { name: 'Reiniciar', exact: true }).click();
    await expect.poll(async () => { const server = (await page.evaluate(() => window.octopus.servidoresLocais())).servidores[0]; return Boolean(server.pid && server.pid !== first.pid && server.estado === 'online'); }, { timeout: 25000, intervals: [500,1000] }).toBe(true);
    await card.getByRole('button', { name: 'Parar', exact: true }).click();
    await expect(card.getByText('Parado', { exact: true })).toBeVisible({ timeout: 25000 });
    await app.close(); app = await launch(); page = await app.firstWindow();
    await page.getByRole('button', { name: 'Servidores locais', exact: true }).click();
    const restored = page.getByRole('article', { name: 'Servidor Escala · desenvolvimento', exact: true });
    await expect(restored.getByText('Parado', { exact: true })).toBeVisible({ timeout: 20000 });
    await restored.getByRole('button', { name: 'Editar Escala · desenvolvimento', exact: true }).click();
    await page.getByLabel('Nome do servidor').fill('Escala · local');
    await page.getByRole('button', { name: 'Salvar servidor', exact: true }).click();
    const updated = page.getByRole('article', { name: 'Servidor Escala · local', exact: true });
    await expect(updated).toBeVisible();
    await updated.getByRole('button', { name: 'Remover Escala · local', exact: true }).click();
    await updated.getByRole('button', { name: 'Remover cadastro', exact: true }).click();
    await expect(updated).toHaveCount(0);
    expect(await readFile(path.join(folder, 'local server.mjs'), 'utf8')).toBe(script);
    await expect(page.getByRole('alert')).toHaveCount(0);
  } finally {
    if (registeredId && app) { try { const page = await app.firstWindow(); await page.evaluate(id => window.octopus.pararServidor(id).catch(() => {}), registeredId); } catch {} }
    await app?.close(); await rm(folder, { recursive: true, force: true });
  }
});

async function assertNotCreated(file: string) { let exists = true; try { await readFile(file); } catch { exists = false; } expect(exists).toBe(false); }

async function externalFixture(count: number) {
  const script = `const http=require('http');let ports=[];for(let i=0;i<${count};i++){const s=http.createServer((q,r)=>r.end('fixture'));s.listen(0,'127.0.0.1',()=>{ports.push(s.address().port);if(ports.length===${count})console.log(JSON.stringify(ports));});}`;
  const child = spawn(process.execPath, ['-e', script], { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  const ports = await new Promise<number[]>((resolve, reject) => {
    let buffer = ''; const timer = setTimeout(() => { child.kill(); reject(new Error('Fixture não iniciou.')); }, 10000);
    child.once('error', error => { clearTimeout(timer); reject(error); });
    child.stdout.on('data', data => { buffer += data; if (buffer.includes('\n')) { clearTimeout(timer); resolve(JSON.parse(buffer.trim())); } });
  });
  return { child, ports };
}
async function responds(port: number): Promise<boolean> {
  return new Promise(resolve => { const req = http.get(`http://127.0.0.1:${port}`, response => { response.resume(); resolve(response.statusCode === 200); }); req.on('error', () => resolve(false)); req.setTimeout(1000, () => { req.destroy(); resolve(false); }); });
}

test('portas: confirma o processo e a memória, cancela, recusa identidade antiga e encerra somente o servidor escolhido', async () => {
  test.setTimeout(90000);
  const folder = await mkdtemp(path.join(tmpdir(), 'octopus terminate ui '));
  const selected = await externalFixture(2); const other = await externalFixture(1);
  const env = Object.fromEntries(Object.entries({ ...process.env, OCTOPUS_DATA_DIR: folder }).filter((entry): entry is [string, string] => entry[1] !== undefined));
  delete env.ELECTRON_RUN_AS_NODE; delete env.OCTOPUS_DEV_URL;
  let app: ElectronApplication | undefined;
  try {
    app = await electron.launch({ args: [path.resolve('dist/main/index.js')], env }); const page = await app.firstWindow();
    await page.getByRole('button', { name: 'Servidores locais', exact: true }).click();
    await page.getByRole('tab', { name: /Portas em uso/ }).click();
    await page.getByLabel('Buscar servidores e portas').fill(String(selected.child.pid));
    const button = page.getByRole('button', { name: `Encerrar PID ${selected.child.pid} na porta ${selected.ports[0]}`, exact: true });
    await expect(button).toBeEnabled({ timeout: 20000 }); await button.click();
    const confirm = page.getByRole('group', { name: `Confirmar encerramento do PID ${selected.child.pid}` });
    await expect(confirm).toContainText('node.exe'); await expect(confirm).toContainText('MB em uso');
    for (const port of selected.ports) await expect(confirm).toContainText(String(port));
    await expect(confirm).toContainText('forçado'); await expect(confirm.getByRole('button', { name: 'Cancelar', exact: true })).toBeFocused();
    await page.screenshot({ path: 'test-results/local-servers-confirm-termination.png' });
    await confirm.getByRole('button', { name: 'Cancelar', exact: true }).click();
    await expect(confirm).toHaveCount(0); expect(await responds(selected.ports[0])).toBe(true);
    const target = (await page.evaluate(() => window.octopus.servidoresLocais())).portas.find(p => p.pid === selected.child.pid)!;
    const error = await page.evaluate(async t => { try { await window.octopus.encerrarProcessoServidor({ pid: t.pid, porta: t.porta, processo: t.processo, inicio_timestamp: '2000-01-01T00:00:00.000Z' }); return ''; } catch (e) { return String(e); } }, target);
    expect(error).toContain('mudou ou já encerrou'); expect(await responds(selected.ports[1])).toBe(true);
    await button.click(); await confirm.getByRole('button', { name: 'Encerrar processo', exact: true }).click();
    await expect(page.getByRole('status').filter({ hasText: `node.exe (PID ${selected.child.pid}) encerrado.` })).toBeVisible({ timeout: 30000 });
    await expect(button).toHaveCount(0, { timeout: 20000 });
    for (const port of selected.ports) expect(await responds(port)).toBe(false);
    expect(await responds(other.ports[0])).toBe(true); await expect(page.getByRole('alert')).toHaveCount(0);
  } finally { await app?.close(); selected.child.kill(); other.child.kill(); await rm(folder, { recursive: true, force: true }); }
});
