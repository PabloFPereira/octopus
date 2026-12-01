import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import type { GitStatus } from '../contracts';
import { projectEnvironment } from '../security';
const execute = promisify(execFile);
export async function gitStatus(cwd: string, target?: string): Promise<GitStatus> {
  try {
    const options = { cwd, windowsHide: true, timeout: 8000, maxBuffer: 2 * 1024 * 1024,
      env: { ...projectEnvironment(), GIT_OPTIONAL_LOCKS: '0', GIT_PAGER: 'cat' } };
    const base = target ? (await execute('git',['merge-base',`refs/heads/${target}`,'HEAD'],options)).stdout.trim() : null;
    const [branch, status, diff, committed] = await Promise.all([
      execute('git', ['--no-optional-locks', 'branch', '--show-current'], options),
      execute('git', ['--no-optional-locks', 'status', '--porcelain=v1', '-z', '--untracked-files=normal'], options),
      execute('git', ['--no-optional-locks', 'diff', '--no-ext-diff', '--no-textconv', ...(base ? [base] : []), '--', '.'], options),
      base ? execute('git',['diff','--name-status',base,'HEAD','--','.'],options) : Promise.resolve({ stdout: '' }),
    ]);
    return { disponivel: true, branch: branch.stdout.trim() || 'HEAD destacado', arquivos: [...new Set([...status.stdout.split('\0').filter(Boolean),...committed.stdout.split('\n').filter(Boolean)])],
      diff: diff.stdout || 'Nenhuma alteração fora do staging. Arquivos novos e alterações no staging aparecem na lista acima.', erro: null };
  } catch { return { disponivel: false, branch: null, arquivos: [], diff: '', erro: 'Git indisponível, diretório sem repositório ou limite de consulta excedido.' }; }
}
