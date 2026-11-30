import { access } from 'node:fs/promises';
import path from 'node:path';

/** Split a launch command into argv. Shell operators are never evaluated here. */
export function parseServerCommand(command: string): string[] {
  if (!command.trim() || /[\x00-\x1f\x7f]/.test(command)) throw new Error('Informe um comando de início em uma única linha.');
  const args: string[] = []; let value = ''; let quote = ''; let started = false;
  for (let i = 0; i < command.length; i++) {
    const c = command[i];
    if (c === '\\' && command[i + 1] === '"' && quote === '"') { value += '"'; i++; started = true; continue; }
    if (quote) { if (c === quote) quote = ''; else value += c; started = true; continue; }
    if (c === '"' || c === "'") { quote = c; started = true; continue; }
    if (c === ' ') { if (started) { args.push(value); value = ''; started = false; } continue; }
    if ('&|<>'.includes(c)) throw new Error('Use um único comando, sem operadores de shell. Para várias etapas, crie um script no projeto.');
    value += c; started = true;
  }
  if (quote) throw new Error('Feche as aspas do comando de início.');
  if (started) args.push(value);
  if (!args[0] || args[0].startsWith('-') || args.length > 100) throw new Error('Comando de início inválido.');
  return args;
}
export async function resolveServerExecutable(executable: string, cwd: string): Promise<string> {
  const explicit = path.isAbsolute(executable) || executable.includes('/') || executable.includes('\\');
  const extensions = process.platform === 'win32' && !path.extname(executable) ? ['.exe', '.cmd', '.bat'] : [''];
  const roots = explicit ? [''] : (process.env.PATH ?? '').split(path.delimiter).filter(Boolean);
  for (const root of roots) for (const extension of extensions) {
    const candidate = explicit ? path.resolve(cwd, executable + extension) : path.join(root.replace(/^"|"$/g, ''), executable + extension);
    try { await access(candidate); return candidate; } catch { /* next PATH entry */ }
  }
  throw new Error(`Executável não encontrado: ${executable}. Confira a instalação ou informe o caminho completo.`);
}
export function serverSpawnCommand(executable: string, args: string[]): { file: string; args: string[]; windowsVerbatimArguments?: boolean } {
  if (process.platform !== 'win32' || !/\.(cmd|bat)$/i.test(executable)) return { file: executable, args };
  // Batch wrappers need cmd.exe. Quoted literals cannot contain shell metacharacters.
  if ([executable, ...args].some(value => /["&|<>^%!\r\n]/.test(value))) throw new Error('Este comando .cmd/.bat contém caracteres de shell. Use um script do projeto com argumentos simples.');
  return { file: process.env.ComSpec || 'C:\\Windows\\System32\\cmd.exe', args: ['/d', '/s', '/c', `"${[executable, ...args].map(value => `"${value}"`).join(' ')}"`], windowsVerbatimArguments: true };
}
