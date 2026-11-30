import { build as bundle } from 'esbuild';
import { build as viteBuild } from 'vite';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

export async function buildDesktop() {
  await bundle({ entryPoints: ['apps/desktop/main/index.ts'], outfile: 'dist/main/index.js',
    bundle: true, platform: 'node', format: 'esm', target: 'node24', external: ['electron', '@anthropic-ai/claude-agent-sdk'] });
  await bundle({ entryPoints: ['apps/desktop/preload/index.ts'], outfile: 'dist/preload/index.cjs',
    bundle: true, platform: 'node', format: 'cjs', target: 'node24', external: ['electron'] });
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await buildDesktop();
  await viteBuild();
}
