// Bundles every src/<action>/index.ts into <action>/dist/index.js.
//
// Each JavaScript action is a directory whose action.yml runs on Node, and
// each needs exactly one src/<action>/index.ts. Composite and Docker actions
// are left alone. All old bundles are deleted first so a removed or renamed
// action cannot leave a committed bundle behind.
import { build } from 'esbuild';
import { globSync, readFileSync, rmSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';

const exclude = ['node_modules/**', '.git/**'];
const actions = globSync('**/action.yml', { exclude })
  .filter((file) => /^\s*using:\s*['"]?node\d+/m.test(readFileSync(file, 'utf8')))
  .map(dirname)
  .sort();
const sources = globSync('src/**/index.ts', { exclude: ['src/lib/**'] })
  .map((entry) => relative('src', dirname(entry)))
  .sort();

const missingSource = actions.filter((action) => !sources.includes(action));
const missingAction = sources.filter((source) => !actions.includes(source));
if (missingSource.length > 0 || missingAction.length > 0) {
  for (const action of missingSource) {
    console.error(`${action}/action.yml has no src/${action}/index.ts`);
  }
  for (const source of missingAction) {
    console.error(`src/${source}/index.ts has no Node ${source}/action.yml`);
  }
  process.exit(1);
}

for (const dist of globSync('**/dist', { exclude })) {
  rmSync(dist, { recursive: true });
}

for (const action of actions) {
  await build({
    entryPoints: [join('src', action, 'index.ts')],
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
