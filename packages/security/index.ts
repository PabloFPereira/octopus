import { realpath, stat } from 'node:fs/promises';
import path from 'node:path';

export async function canonicalDirectory(directory: string): Promise<string> {
  if (!path.isAbsolute(directory)) throw new Error('Selecione um diretório absoluto.');
  let canonical: string;
  try {
    canonical = await realpath(directory);
    if (!(await stat(canonical)).isDirectory()) throw new Error();
  } catch { throw new Error('Diretório inexistente ou inacessível.'); }
  return canonical;
}

export function pathKey(directory: string): string {
  const normalized = path.resolve(directory);
  return process.platform === 'win32' ? normalized.toLowerCase() : normalized;
}

export function pathsOverlap(a: string, b: string): boolean {
  const first = pathKey(a); const second = pathKey(b);
  return first === second || first.startsWith(second + path.sep) || second.startsWith(first + path.sep);
}

// Applied to diagnostic output. Prompts and responses remain explicit conversation history.
export function redactDiagnostics(value: string): string {
  return value.replace(/\b(?:sk-[a-zA-Z0-9_-]{8,}|gh[pousr]_[a-zA-Z0-9]{8,})\b/g, '[SEGREDO REMOVIDO]')
    .replace(/((?:api[_-]?key|access[_-]?token|authorization)\s*[:=]\s*)(?:Bearer\s+)?[^\s,;]+/gi, '$1[SEGREDO REMOVIDO]');
}
