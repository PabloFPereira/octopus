import { test, expect, _electron as electron, type ElectronApplication } from '@playwright/test';
import { mkdtemp, mkdir, rm } from 'node:fs/promises';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { Store } from '../../packages/persistence';

test('interface cria duas sessões Claude no mesmo projeto e permite trabalhar lado a lado', async () => {
  const folder = await mkdtemp(path.join(tmpdir(), 'octopus-shared-project-'));
  const userData = path.join(folder, 'data'); await mkdir(userData);
  const store = new Store(path.join(userData, 'octopus.sqlite'), path.resolve('migrations/001_initial.sql'));
  const project = store.createProject('Projeto compartilhado', folder);
  const first = store.createSession(project, 'claude', 'Análise do backend');
  store.saveLayout({ abertas: [first.sessao_id], ativa: first.sessao_id, dividido: false, tema: 'escuro', som: false, silenciadas: [] });
  store.close();
  const env = Object.fromEntries(Object.entries({ ...process.env, OCTOPUS_DATA_DIR: userData }).filter((entry): entry is [string, string] => entry[1] !== undefined));
  delete env.ELECTRON_RUN_AS_NODE; delete env.OCTOPUS_DEV_URL;
  let app: ElectronApplication | undefined;
  try {
    app = await electron.launch({ args: [path.resolve('dist/main/index.js')], env });
    const page = await app.firstWindow();
    await page.getByRole('button', { name: 'Nova sessão em Projeto compartilhado' }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByRole('button', { name: /Claude Code/ }).click();
    await dialog.getByLabel('Nome da sessão').fill('Análise do frontend');
    await dialog.getByRole('button', { name: 'Criar sessão', exact: true }).click();
    await expect(dialog).toHaveCount(0, { timeout: 25000 });
    await expect(page.getByRole('tab', { name: /Análise do backend/ })).toBeVisible();
    await expect(page.getByRole('tab', { name: /Análise do frontend/ })).toBeVisible();
    await page.getByRole('button', { name: 'Dividir visualização' }).click();
    await expect(page.getByRole('region', { name: 'Conversa Análise do backend' })).toBeVisible();
    await expect(page.getByRole('region', { name: 'Conversa Análise do frontend' })).toBeVisible();
    await page.getByLabel('Mensagem para Análise do backend').fill('Rascunho exclusivo do backend');
    await page.getByLabel('Mensagem para Análise do frontend').fill('Rascunho exclusivo do frontend');
    await expect(page.getByLabel('Mensagem para Análise do backend')).toHaveValue('Rascunho exclusivo do backend');
    await expect(page.getByLabel('Mensagem para Análise do frontend')).toHaveValue('Rascunho exclusivo do frontend');
    const snapshot = await page.evaluate(() => window.octopus.carregar());
    expect(snapshot.sessoes).toHaveLength(2);
    expect(new Set(snapshot.sessoes.map(s => s.caminho_execucao)).size).toBe(1);
    expect(snapshot.sessoes.every(s => s.sessao_externa_id === null)).toBe(true);
    await page.screenshot({ path: 'test-results/shared-project.png' });
  } finally { await app?.close(); await rm(folder, { recursive: true, force: true }); }
});
