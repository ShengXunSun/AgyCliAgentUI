import { build } from 'esbuild';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const rootDir = resolve(__dirname, '..');

await build({
  entryPoints: [resolve(__dirname, 'src/main.ts')],
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node22',
  outfile: resolve(__dirname, 'dist/main.cjs'),
  external: ['electron', 'bufferutil', 'utf-8-validate'],
  alias: {
    '@astra/server': resolve(rootDir, 'server/src/index.ts'),
    '@astra/shared': resolve(rootDir, 'shared/src/index.ts'),
  },
  sourcemap: true,
});
