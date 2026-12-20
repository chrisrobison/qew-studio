// Every example listed in examples/index.json compiles cleanly, finds all its media, and has the documented shape.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { compileTimeline, evaluate } from '../packages/core/index.js';
import { compileFile } from '../packages/loader/node.js';
import { resolveFromDisk } from '../packages/export/assets.js';

const DIR = new URL('../examples/', import.meta.url).pathname;
const index = JSON.parse(readFileSync(join(DIR, 'index.json'), 'utf8'));

test('index.json lists every .qew file in examples/ exactly once', () => {
  const files = readdirSync(DIR).filter(f => f.endsWith('.qew')).sort();
  assert.deepEqual(index.map(e => e.file).sort(), files);
  for (const e of index) {
    for (const k of ['file', 'title', 'category', 'description']) assert.ok(e[k], `${e.file} lacks ${k}`);
    assert.ok(Array.isArray(e.features) && e.features.length, `${e.file} lacks features`);
  }
  assert.ok(new Set(index.map(e => e.category)).size >= 8, 'a diverse set of categories');
});

for (const e of index) {
  test(`example ${e.file}: compiles without warnings and all media exist`, async () => {
    const { timeline: tl } = await compileFile(join(DIR, e.file), { seed: 'test' });
    assert.deepEqual(tl.warnings, [], 'no compiler warnings');
    assert.ok(tl.clips.length > 0);
    const { missing } = await resolveFromDisk(tl, DIR);
    assert.deepEqual(missing, []);
    const at = e.thumbAt ?? 0;
    assert.ok(at >= 0 && at < tl.composition.duration, 'thumbAt is inside the composition');
    assert.ok(evaluate(tl, at).layers.length > 0, `something is on screen at thumbAt (${at}s)`);
  });
}

test('looping examples are long-running or flagged for loop; seeds behave', () => {
  const kiosk = compileTimeline(readFileSync(join(DIR, 'lobby-kiosk-loop.qew'), 'utf8'), { seed: 'a' });
  const other = compileTimeline(readFileSync(join(DIR, 'lobby-kiosk-loop.qew'), 'utf8'), { seed: 'b' });
  const tips = tl => tl.clips.filter(c => c.track === 'card' && c.start % 30 >= 15).map(c => c.text);
  assert.equal(tips(kiosk).length, 10);                     // 5 minutes / 30 s cycles
  assert.notDeepEqual(tips(kiosk), tips(other));              // a different seed gives a different run of tips
  assert.ok(new Set(tips(kiosk)).size > 2, 'tips vary between cycles');
  const menu = (d) => compileTimeline(readFileSync(join(DIR, 'signage-menu-board.qew'), 'utf8'), { date: new Date(d) });
  assert.equal(menu('2027-03-01').clips.find(c => c.track === 'panel' && c.start === 40).text,
    menu('2027-03-01T23:00:00Z').clips.find(c => c.track === 'panel' && c.start === 40).text); // same day, same special
});
test('lyric video timing follows bpm (bars)', () => {
  const src = readFileSync(join(DIR, 'lyric-video.qew'), 'utf8');
  const lines = tl => tl.clips.filter(c => c.track === 'lyric').map(c => [c.start, c.end]);
  assert.deepEqual(lines(compileTimeline(src)).slice(0, 2), [[0, 2.5], [2.5, 5]]);
  const fast = compileTimeline(src.replace('bpm 96', 'bpm 120'));
  assert.deepEqual(lines(fast).slice(0, 2), [[0, 2], [2, 4]]);
});
test('pitch deck: changing a slide length re-times every later slide', () => {
  const src = readFileSync(join(DIR, 'pitch-deck.qew'), 'utf8');
  const slides = tl => tl.clips.filter(c => c.track === 'slide').map(c => c.start);
  assert.deepEqual(slides(compileTimeline(src)), [0, 8, 22, 36, 50]);
  assert.deepEqual(slides(compileTimeline(src.replace('duration 8s\n    fade in 1s out 600ms', 'duration 10s\n    fade in 1s out 600ms'))), [0, 10, 24, 38, 52]);
});
