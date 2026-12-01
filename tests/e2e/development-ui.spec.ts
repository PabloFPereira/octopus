import { test, expect, _electron as electron } from '@playwright/test';
import { mkdtemp, mkdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Store } from '../../packages/persistence';

test('experiência de desenvolvimento: resultado em destaque, comandos recolhidos e autorização de CLI visível', async () => {
  test.setTimeout(60000);
  const folder = await mkdtemp(path.join(tmpdir(), 'octopus-dev-ui-')); const data = path.join(folder, 'data'); await mkdir(data);
  const store = new Store(path.join(data, 'octopus.sqlite'), path.resolve('migrations/001_initial.sql'));
  const project = store.createProject('Projeto local', folder); const session = store.createSession(project, 'claude', 'Desenvolvimento local');
  const run = store.startExecution(session.sessao_id, 'Ajuste o cálculo e valide.');
  store.recordActivity(session.sessao_id, run.id, { id: 'edit', tipo: 'arquivo', titulo: 'Alterar arquivo', detalhe: 'calculate.js', estado: 'concluida' });
  store.recordActivity(session.sessao_id, run.id, { id: 'check', tipo: 'comando', titulo: 'Comando CLI', detalhe: 'node check.mjs', saida: 'TESTES_OK\n<script>window.activityHacked=true</script>', estado: 'concluida', codigo_saida: 0 });
  store.addMessage(session.sessao_id, run.id, 'assistente', '**Alterado:** cálculo corrigido.\n\n**Validação:** testes passaram.');
  store.finishExecution(session.sessao_id, run.id, 'concluida', 0, null); store.setState(session.sessao_id, 'ociosa');
  store.saveLayout({ abertas: [session.sessao_id], ativa: session.sessao_id, dividido: false, tema: 'claro', som: false, silenciadas: [] }); store.close();
  const env = Object.fromEntries(Object.entries({ ...process.env, OCTOPUS_DATA_DIR: data }).filter((entry): entry is [string, string] => entry[1] !== undefined)); delete env.ELECTRON_RUN_AS_NODE; delete env.OCTOPUS_DEV_URL;
  const app = await electron.launch({ args: [path.resolve('dist/main/index.js')], env });
  try {
    const page = await app.firstWindow();
    await expect(page.getByText('cálculo corrigido.', { exact: false })).toBeVisible();
    const activity = page.locator('.execution-activity'); await expect(activity).toBeVisible();
    await expect(activity).not.toHaveAttribute('open'); await expect(page.getByText('node check.mjs', { exact: true })).not.toBeVisible();
    await expect(activity.locator('summary').first()).toContainText('1 comando · 1 edição');
    await page.screenshot({ path: 'test-results/development-result-compact.png' });
    await activity.locator('summary').first().click(); await expect(page.getByText('node check.mjs', { exact: true })).toBeVisible();
    await activity.getByText('Ver saída', { exact: true }).click(); await expect(activity.locator('pre')).toContainText('TESTES_OK');
    expect(await page.evaluate(() => (window as any).activityHacked)).toBeUndefined();
    await page.screenshot({ path: 'test-results/development-command-details.png' });
    await page.getByRole('button', { name: 'Permitir edições e comandos', exact: true }).click();
    await expect(page.getByText('Esta sessão está em somente leitura.', { exact: true })).toHaveCount(0);
    expect((await page.evaluate(() => window.octopus.carregar())).sessoes[0].modo_acesso).toBe('direto');
    await page.getByRole('button', { name: 'Configurar agente', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Rápido · Haiku', exact: true })).toBeEnabled();
    await expect(page.getByLabel('Política de aprovação')).toHaveValue('direto');
    await expect(page.getByRole('alert')).toHaveCount(0);
  } finally { await app.close(); await rm(folder, { recursive: true, force: true }); }
});
