import { test, expect, _electron as electron, type ElectronApplication } from '@playwright/test';
import { mkdtemp, mkdir, rm } from 'node:fs/promises';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { Store } from '../../packages/persistence';

test('renomear atualiza conversa, aba e lista, preservando histórico após reinício', async () => {
  const folder = await mkdtemp(path.join(tmpdir(), 'octopus-rename-'));
  const userData = path.join(folder, 'data'); await mkdir(userData);
  const store = new Store(path.join(userData, 'octopus.sqlite'), path.resolve('migrations/001_initial.sql'));
  const project = store.createProject('Projeto de teste', folder);
  const session = store.createSession(project, 'simulado', 'Nome original');
  const execution = store.startExecution(session.sessao_id, 'Histórico que deve permanecer');
  store.addMessage(session.sessao_id, execution.id, 'assistente', 'Resposta preservada.');
  store.finishExecution(session.sessao_id, execution.id, 'concluida', 0, null);
  store.setState(session.sessao_id, 'ociosa'); store.setExternalId(session.sessao_id, 'identificador-preservado');
  store.saveLayout({ abertas: [session.sessao_id], ativa: session.sessao_id, dividido: false, tema: 'escuro', som: false, silenciadas: [] });
  store.close();
  const env = Object.fromEntries(Object.entries({ ...process.env, OCTOPUS_DATA_DIR: userData }).filter((entry): entry is [string, string] => entry[1] !== undefined));
  delete env.ELECTRON_RUN_AS_NODE; delete env.OCTOPUS_DEV_URL;
  const launch = () => electron.launch({ args: [path.resolve('dist/main/index.js')], env });
  let app: ElectronApplication | undefined;
  try {
    app = await launch(); let page = await app.firstWindow();
    await page.getByRole('button', { name: 'Renomear sessão', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Renomear sessão' });
    await expect(dialog.getByLabel('Nome da sessão')).toBeFocused();
    await expect(dialog.getByLabel('Nome da sessão')).toHaveValue('Nome original');
    await dialog.getByLabel('Nome da sessão').fill('   ');
    await expect(dialog.getByRole('button', { name: 'Salvar nome' })).toBeDisabled();
    await dialog.getByLabel('Nome da sessão').fill('Descartar edição');
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    await expect(page.getByRole('tab', { name: 'Pronta Nome original', exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Renomear sessão', exact: true }).click();
    await dialog.getByLabel('Nome da sessão').fill('  Revisão da escala  ');
    await dialog.getByLabel('Nome da sessão').press('Enter');
    await expect(dialog).toHaveCount(0);
    await expect(page.getByRole('tab', { name: 'Pronta Revisão da escala', exact: true })).toBeVisible();
    await expect(page.locator('.session-nav strong')).toHaveText('Revisão da escala');
    await expect(page.getByRole('heading', { name: 'Revisão da escala', exact: true })).toBeVisible();
    await expect(page.getByText('Histórico que deve permanecer', { exact: true })).toBeVisible();
    await page.screenshot({ path: 'test-results/session-renamed.png' });
    // IPC validation also protects callers that do not use the form.
    const rejected = await page.evaluate(async id => {
      try { await window.octopus.renomearSessao(id, ' '); return false; } catch { return true; }
    }, session.sessao_id);
    expect(rejected).toBe(true);
    await app.close(); app = await launch(); page = await app.firstWindow();
    await expect(page.getByRole('tab', { name: 'Pronta Revisão da escala', exact: true })).toBeVisible();
    await expect(page.getByText('Resposta preservada.', { exact: true })).toBeVisible();
    const saved = await page.evaluate(() => window.octopus.carregar());
    expect(saved.sessoes[0].sessao_id).toBe(session.sessao_id);
    expect(saved.sessoes[0].sessao_externa_id).toBe('identificador-preservado');
  } finally { await app?.close(); await rm(folder, { recursive: true, force: true }); }
});
