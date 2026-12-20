// Builds dist/qew-playground.js: one self-contained classic script (compiler + renderer + <qew-playground>), no dependencies.
//   <script src="https://cdn.jsdelivr.net/npm/@qew-studio/qew-playground@0.5"></script>
// Run: node packages/playground/build.mjs
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { gzipSync } from 'node:zlib';

const root = new URL('../', import.meta.url);
const MODULES = ['core/time.js', 'core/animation.js', 'core/parser.js', 'core/evaluator.js', 'core/variables.js', 'core/link.js', 'core/compiler.js', 'core/timeline.js', 'loader/loader.js', 'runtime/mixer.js', 'runtime/layout.js', 'runtime/player.js',
  'studio/highlight.js', 'playground/share.js', 'playground/experiments.js', 'playground/diagnostics.js', 'playground/timeline-view.js', 'playground/qew-playground.js'];
const STUDIO = 'https://chrisrobison.github.io/qew-studio/packages/studio/index.html';

const parts = [];
for (const path of MODULES) {
  let s = await readFile(new URL(path, root), 'utf8');
  s = s.replace(/\/\*@studio\*\/[\s\S]*?\/\*@end\*\//, JSON.stringify(STUDIO))
    .replace(/^import\s[^;]*;\s*$/gm, '')
    ;
  if (/^\s*import\s/m.test(s) || /^\s*export\s+(?!class|function|async|const|let)/m.test(s) || /import\.meta/.test(s)) throw new Error(`bundle: unhandled import/export/import.meta in ${path}`);
  // Each module gets its own scope; only its exports are shared (so two modules may use the same private name).
  const names = [...s.matchAll(/^export\s+(?:async\s+)?(?:class|function|const|let)\s+(\w+)/gm)].map(m => m[1]);
  s = s.replace(/^export\s+(?=class|function|async|const|let)/gm, '');
  parts.push(`// --- ${path}\n${names.length ? `const { ${names.join(', ')} } = (() => {\n${s.trim()}\nreturn { ${names.join(', ')} };\n})();` : `{\n${s.trim()}\n}`}`);
}
const { version, name } = JSON.parse(await readFile(new URL('playground/package.json', root), 'utf8'));
const body = `(() => {\n'use strict';\n${parts.join('\n\n')}\n})();`;
new Function(body); // syntax check: catches duplicate top-level names between modules
const out = `/*! ${name} ${version} | MIT | https://github.com/chrisrobison/qew-studio */\n${body}\n`;
await mkdir(new URL('playground/dist/', root), { recursive: true });
await writeFile(new URL('playground/dist/qew-playground.js', root), out);
console.log(`dist/qew-playground.js  ${(out.length / 1024).toFixed(1)} KB (${(gzipSync(out).length / 1024).toFixed(1)} KB gzip)`);
