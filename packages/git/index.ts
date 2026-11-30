import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import type { GitStatus } from '../contracts';
const execute = promisify(execFile);
export async function gitStatus(cwd: string): Promise<GitStatus> {
  try {
    const options = { cwd, windowsHide: true, timeout: 8000, maxBuffer: 2 * 1024 * 1024,
      env: { ...process.env, GIT_OPTIONAL_LOCKS: '0', GIT_PAGER: 'cat' } };
    const [branch, status, diff] = await Promise.all([
      execute('git', ['--no-optional-locks', 'branch', '--show-current'], options),
      execute('git', ['--no-optional-locks', 'status', '--porcelain=v1', '-z', '--untracked-files=normal'], options),
      execute('git', ['--no-optional-locks', 'diff', '--no-ext-diff', '--no-textconv', '--', '.'], options),
    ]);
    return { disponivel: true, branch: branch.stdout.trim() || 'HEAD destacado', arquivos: status.stdout.split('\0').filter(Boolean),
      diff: diff.stdout || 'Nenhuma alteração fora do staging. Arquivos novos e alterações no staging aparecem na lista acima.', erro: null };
  } catch { return { disponivel: false, branch: null, arquivos: [], diff: '', erro: 'Git indisponível, diretório sem repositório ou limite de consulta excedido.' }; }
}
