// Bundles every src/<action>/index.ts into <action>/dist/index.js.
import { build } from 'esbuild';
import { readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';

const entries = readdirSync('src', { recursive: true })
  .filter((path) => path.endsWith('/index.ts') && !path.startsWith('lib/'))
  .sort();

for (const entry of entries) {
  const action = dirname(entry);
  await build({
    entryPoints: [join('src', entry)],
    outfile: join(action, 'dist', 'index.js'),
    bundle: true,
    platform: 'node',
    target: 'node24',
    format: 'esm',
    // Bundled CommonJS dependencies still call require().
    banner: {
      js: "import { createRequire } from 'node:module'; const require = createRequire(import.meta.url);",
    },
    minify: true,
    legalComments: 'none',
    logLevel: 'warning',
  });
  console.log(`built ${action}/dist/index.js`);
}
