// Qew export: build the single-file browser runtime (<qew-player> + renderer + evaluator) from the
// same source modules Studio and the web component use. No parser or compiler is included.
// `read(relPath)` returns a module's source text (fs in Node, fetch in the browser).
// `bundleRuntime(read)` omits the parser (exports ship compiled timelines); `bundleRuntime(read, { compiler: true })` includes it,
// so `<qew-player src="show.qew">` and inline `<script type="text/qew">` work too (the standalone build published as `@qew-studio/qew-player`).
const RUNTIME = ['core/time.js', 'core/animation.js', 'core/evaluator.js', 'core/variables.js', 'runtime/mixer.js', 'runtime/layout.js', 'runtime/player.js', 'runtime/qew-player.js'];
const COMPILER = ['core/parser.js', 'core/link.js', 'core/compiler.js', 'core/timeline.js', 'loader/loader.js'];
const STUB = "async function compileSource() { throw new Error('This export contains a precompiled timeline; Qew source is not supported here.'); }";
const DIRECT = 'async function compileSource(text, base) { return (await compileProject({ name: new URL(base).pathname.split("/").pop() || "main.qew", text }, { read: fetchReader(base) })).timeline; }';

export async function bundleRuntime(read, { compiler = false } = {}) {
  const MODULES = compiler ? ['core/time.js', 'core/animation.js', 'core/evaluator.js', 'core/variables.js', ...COMPILER, ...RUNTIME.slice(4)] : RUNTIME;
  const out = [];
  for (const path of MODULES) {
    let s = await read(path);
    s = s.replace(/\/\*@source-start\*\/[\s\S]*?\/\*@source-end\*\//, compiler ? DIRECT : STUB)
      .replace(/^import\s[^;]*;\s*$/gm, '')
      .replace(/^export\s+(?=class|function|async|const|let)/gm, '');
    if (/^\s*(import|export)\s/m.test(s)) throw new Error(`bundle: unhandled import/export in ${path}`);
    out.push(`// --- ${path}\n${s.trim()}`);
  }
  return `(() => {\n'use strict';\n${out.join('\n\n')}\n})();`;
}
