import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { access, copyFile, lstat, mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const pkg = JSON.parse(await readFile(path.join(root, 'package.json'), 'utf8'));
const share = path.join(root, 'share'); const destination = path.join(share, 'Octopus');
const zip = path.join(share, `Octopus-Source-${pkg.version}.zip`);
const exists = async file => access(file).then(() => true, () => false);
if (await exists(destination) || await exists(zip)) throw new Error('A cópia pública já existe. Preserve ou mova share/Octopus e seu ZIP antes de gerar outra; nenhuma cópia será sobrescrita.');
if (process.platform !== 'win32') throw new Error('Este script de distribuição usa o Compactador do PowerShell no Windows.');
const files = []; const excluded = /^(node_modules|dist|release|share|test-results|playwright-report|__pycache__|\.git|\.axon|\.venv|\.octopus.*)$/i;
const extensions = new Set(['.ts', '.tsx', '.js', '.mjs', '.cjs', '.py', '.json', '.css', '.html', '.svg', '.png', '.ico', '.sql', '.md', '.yml']);
async function collect(relative) {
  const file = path.join(root, relative); const stat = await lstat(file);
  if (stat.isSymbolicLink()) throw new Error(`A cópia pública não inclui links: ${relative}`);
  if (stat.isDirectory()) { for (const entry of await readdir(file)) if (!excluded.test(entry) && !entry.startsWith('.env')) await collect(path.join(relative, entry)); }
  else if (extensions.has(path.extname(file))) files.push(relative);
}
for (const directory of ['apps', 'assets', 'migrations', 'packages', 'scripts', 'tests', '.github']) await collect(directory);
for (const relative of ['README.md', 'Octopus.md', 'THIRD_PARTY_NOTICES.md', 'package.json', 'package-lock.json', 'tsconfig.json', 'vite.config.ts', 'playwright.config.ts', 'electron-builder.yml', '.gitignore', '.gitattributes', 'docs/guia-de-uso.md', 'docs/axon-integracao.md', 'docs/distribuicao.md', 'docs/release-notes.md', 'docs/fluxo-desenvolvimento.md', 'docs/isolamento-e-integracao.md', 'LICENSE']) if (await exists(path.join(root, relative))) files.push(relative);
// Inspect the selected content before making the public directory. Local inventory
// reports are excluded by allowlist, never copied then deleted afterward.
for (const relative of files) {
  if (['.png', '.ico'].includes(path.extname(relative))) continue;
  const text = await readFile(path.join(root, relative), 'utf8');
  const profile = process.env.USERPROFILE;
  if ((profile && (text.includes(profile) || text.includes(profile.replaceAll('\\', '\\\\')))) || /C:\\\\?Databricks\\/i.test(text)) throw new Error(`Revise o caminho pessoal antes de compartilhar: ${relative}`);
  if (/sk-(?:proj-|ant-)[A-Za-z0-9_-]{32,}/.test(text) || /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/.test(text)) throw new Error(`Possível credencial em ${relative}; cópia pública recusada.`);
}
const manifest = [];
await mkdir(destination, { recursive: true });
for (const relative of files.sort()) {
  const output = path.join(destination, relative); await mkdir(path.dirname(output), { recursive: true });
  await copyFile(path.join(root, relative), output);
  const contents = await readFile(output); manifest.push({ arquivo: relative.replaceAll('\\', '/'), bytes: contents.length, sha256: createHash('sha256').update(contents).digest('hex') });
}
await writeFile(path.join(destination, 'PUBLIC_MANIFEST.json'), JSON.stringify({ versao: pkg.version, arquivos: manifest }, null, 2) + '\n');
const script = "$ErrorActionPreference='Stop';$v=([Console]::In.ReadToEnd()|ConvertFrom-Json);Compress-Archive -LiteralPath $v.source -DestinationPath $v.zip -CompressionLevel Optimal";
await new Promise((resolve, reject) => {
  const child = spawn(path.join(process.env.SystemRoot || 'C:\\Windows', 'System32/WindowsPowerShell/v1.0/powershell.exe'), ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')], { windowsHide: true, stdio: ['pipe', 'ignore', 'pipe'] });
  let error = ''; child.stderr.on('data', data => { error += data; }); child.once('error', reject); child.once('close', code => code === 0 ? resolve() : reject(new Error(error || `Compactação falhou: ${code}`))); child.stdin.end(JSON.stringify({ source: destination, zip }));
});
async function hash(file) { const digest = createHash('sha256'); for await (const data of createReadStream(file)) digest.update(data); return digest.digest('hex'); }
const artifacts = [zip];
for (const name of [`Octopus-Setup-${pkg.version}-x64.exe`, `Octopus-Portable-${pkg.version}-x64.exe`]) {
  const file = path.join(root, 'release', name); if (await exists(file)) artifacts.push(file);
}
const sums = await Promise.all(artifacts.map(async file => `${await hash(file)}  ${path.basename(file)}`));
await writeFile(path.join(share, 'SHA256SUMS.txt'), sums.join('\n') + '\n');
console.log(`${files.length} arquivos públicos em ${destination}\nZIP: ${zip}\nHashes: ${path.join(share, 'SHA256SUMS.txt')}`);
