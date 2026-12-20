import test from 'node:test';
import assert from 'node:assert/strict';
import * as E from '../packages/core/edit.js';
import { compileTimeline } from '../packages/core/index.js';

const S = `# my show
show "Demo"
size 1280x720
bpm 120

track bg layer 0
track title layer 5

pool pics
  "a.jpg"
  "b.jpg"

at 0s
  image "bg.jpg" on track bg duration 10s   # backdrop
  text "Hello"  on track title duration 3s fade in 500ms as hello

after hello + 1s
  text "World" duration 2s as world
    color "#ff0"
    size 40

with world
  audio "beep.mp3" volume 0.5

at 6s
  image choose pics duration 2s
  fade title to 0 over 1s as dim
`;
const L = (text, needle) => text.split('\n').findIndex(l => l.includes(needle)) + 1;
const clips = t => compileTimeline(t).clips ?? compileTimeline(t).events;

test('outline finds structure', () => {
  const o = E.outline(S);
  assert.equal(o.at(L(S, 'text "Hello"')).kind, 'clip');
  assert.equal(o.at(L(S, 'after hello')).kind, 'block');
  assert.equal(o.at(L(S, 'color "#ff0"')).kind, 'prop');
  assert.equal(o.at(L(S, '"a.jpg"')).kind, 'poolitem');
  assert.equal(o.at(L(S, 'fade title')).kind, 'fade');
  assert.deepEqual(E.blockInfo(o.at(L(S, 'after hello'))), { op: 'after', mode: 'after', name: 'hello', edge: 'end', sign: 1, offset: '1s' });
});

test('setOption replaces in place and keeps comments and spacing', () => {
  const ln = L(S, 'image "bg.jpg"');
  const r = E.setOption(S, ln, 'duration', '12s');
  assert.equal(r.text, S.replace('duration 10s   # backdrop', 'duration 12s   # backdrop'));
  assert.equal(E.setOption(S, L(S, 'text "Hello"'), 'fadeOut', '1s').text.split('\n')[L(S, 'text "Hello"') - 1], '  text "Hello"  on track title duration 3s fade in 500ms out 1s as hello');
});
test('setOption adds, removes, and handles property lines', () => {
  const add = E.setOption(S, L(S, 'audio "beep'), 'pan', -0.5).text;
  assert.match(add, /audio "beep.mp3" volume 0.5 pan -0.5/);
  const rm = E.setOption(S, L(S, 'audio "beep'), 'volume', null).text;
  assert.match(rm, /audio "beep.mp3"\n/);
  const prop = E.setOption(S, L(S, 'text "World"'), 'size', 52).text;
  assert.match(prop, /    size 52\n/);
  const rmProp = E.setOption(S, L(S, 'text "World"'), 'color', null).text;
  assert.doesNotMatch(rmProp, /#ff0/);
  const addProp = E.setOption(S, L(S, 'text "World"'), 'opacity', 0.5).text;
  assert.match(addProp, /    size 40\n    opacity 0.5\n/);
  assert.match(E.setOption(S, L(S, 'text "Hello"'), 'position', { x: 10, y: 20.5 }).text, /position 10% 20.5%/);
  assert.match(E.setOption(S, L(S, 'text "Hello"'), 'outline', { color: '#000', width: 3 }).text, /outline "#000" 3/);
  assert.match(E.setOption(S, L(S, 'audio "beep'), 'loop', true).text, /audio "beep.mp3" volume 0.5 loop/);
});
test('setOption on a fade-in with no previous fade, and removing both', () => {
  const t = E.setOption(S, L(S, 'audio "beep'), 'fadeIn', '2s').text;
  assert.match(t, /fade in 2s/);
  const t2 = E.setOption(t, L(t, 'audio "beep'), 'fadeIn', null).text;
  assert.doesNotMatch(t2.split('\n')[L(t2, 'audio "beep') - 1], /fade/);
});
test('invalid edits throw and never produce broken text', () => {
  assert.throws(() => E.setOption(S, L(S, 'text "Hello"'), 'volume', 'loud'), E.EditError);
  assert.throws(() => E.setOption(S, 3, 'duration', '1s'), E.EditError);
});
test('setClipContent / pools', () => {
  assert.match(E.setClipContent(S, L(S, 'text "Hello"'), 'Hi "there"').text, /text "Hi \\"there\\""/);
  assert.match(E.setClipPool(S, L(S, 'image "bg.jpg"'), 'pics').text, /image choose pics on track bg/);
  assert.match(E.setPool(S, 'pics', ['x.jpg', 'y.jpg', 'z.jpg']).text, /pool pics\n  "x.jpg"\n  "y.jpg"\n  "z.jpg"\n\nat 0s/);
  assert.match(E.setPool(S, 'more', ['q.jpg']).text, /track title layer 5\n[^]*pool more\n  "q.jpg"/);
  assert.doesNotMatch(E.deletePool(S.replace('choose pics', '"a.jpg"'), 'pics').text, /pool pics/);
  assert.match(E.renamePool(S, 'pics', 'photos').text, /pool photos[^]*choose photos/);
});
test('updateFade', () => {
  const r = E.updateFade(S, L(S, 'fade title'), { to: 0.4, over: '2s' }).text;
  assert.match(r, /fade title to 0.4 over 2s as dim/);
  assert.match(E.updateFade(S, L(S, 'fade title'), { name: null }).text, /over 1s\n/);
  assert.match(E.updateFade(S, L(S, 'fade title'), { track: 'bg' }).text, /fade bg to 0/);
});
test('setBlockTiming and moveNode: lone clip moves its block', () => {
  assert.match(E.setBlockTiming(S, L(S, 'after hello'), { mode: 'after', name: 'hello', sign: 1, offset: '2.5s' }).text, /after hello \+ 2.5s/);
  assert.match(E.setBlockTiming(S, L(S, 'with world'), { mode: 'edge', name: 'world', edge: 'end', sign: -1, offset: '1s' }).text, /at world.end - 1s/);
  const moved = E.moveNode(S, L(S, 'text "World"'), 0.5);
  assert.match(moved.text, /after hello \+ 1.5s\n  text "World"/);
  const m2 = E.moveNode(moved.text, moved.line, -2);
  assert.match(m2.text, /after hello - 0.5s/);
  const m3 = E.moveNode(S, L(S, 'fade title'), 1); // fade shares the block with an image: splits out
  assert.match(m3.text, /at 7s\n  fade title/);
  assert.equal(m3.text.split('\n')[m3.line - 1].trim().startsWith('fade'), true);
});
test('moveNode splits a clip out of a shared block', () => {
  const r = E.moveNode(S, L(S, 'image "bg.jpg"'), 2);
  assert.match(r.text, /at 0s\n  text "Hello"[^]*at 2s\n  image "bg.jpg"/);
  assert.equal(r.text.split('\n')[r.line - 1].includes('bg.jpg'), true);
  compileTimeline(r.text);
});
test('moveNode in bars keeps the unit', () => {
  const t = 'bpm 120\nat 2 bars\n  text "x" duration 1s\n';
  assert.match(E.moveNode(t, 3, 2, { bpm: 120 }).text, /at 3 bars/);
});
test('addClip joins or inserts blocks chronologically', () => {
  const a = E.addClip(S, { type: 'text', text: 'New', start: 6, track: 'title', duration: 2 });
  assert.match(a.text, /at 6s\n  image choose pics[^]*\n  fade title to 0 over 1s as dim\n  text "New" on track title duration 2s/);
  const b = E.addClip(S, { type: 'image', source: 'z.png', start: 4, options: { opacity: 0.5 } });
  assert.match(b.text, /at 4s\n  image "z.png" opacity 0.5/);
  assert.ok(b.text.indexOf('at 4s') < b.text.indexOf('at 6s'));
  assert.equal(b.text.split('\n')[b.line - 1].trim().startsWith('image "z.png"'), true);
  const c = E.addClip('show "x"\n', { type: 'text', start: 0 });
  assert.match(c.text, /at 0s\n  text "New text"/);
});
test('addFade, delete, duplicate', () => {
  assert.match(E.addFade(S, { start: 8, track: 'bg', to: 0, over: '2s' }).text, /at 8s\n  fade bg to 0 over 2s/);
  const d = E.deleteNode(S, L(S, 'audio "beep'));
  assert.doesNotMatch(d.text, /with world/);                      // emptied block goes too
  assert.throws(() => E.deleteNode(S, L(S, 'text "World"')), /unknown event 'world'/); // `with world` depends on it: refused, text untouched
  const noDep = S.replace('with world\n  audio "beep.mp3" volume 0.5\n\n', '');
  assert.doesNotMatch(E.deleteNode(noDep, L(noDep, 'text "World"')).text, /color "#ff0"|size 40/); // children go with it
  const dup = E.duplicateNode(S, L(S, 'text "Hello"'));
  assert.equal((dup.text.match(/text "Hello"/g) || []).length, 2);
  assert.equal((dup.text.match(/as hello/g) || []).length, 1);   // names stay unique
});
test('tracks and settings', () => {
  assert.match(E.setTrackLayer(S, 'title', 9).text, /track title layer 9/);
  assert.match(E.setTrackLayer(S, 'fx', 3).text, /track title layer 5\ntrack fx layer 3\n/);
  assert.doesNotMatch(E.setTrackLayer(S, 'bg', null).text, /^track bg/m);
  const r = E.renameTrack(S, 'title', 'caption').text;
  assert.doesNotMatch(r, /\btitle\b/);
  assert.match(r, /track caption layer 5[^]*on track caption[^]*fade caption to 0/);
  assert.match(E.setSetting(S, 'size', '1920x1080').text, /size 1920x1080/);
  assert.match(E.setSetting(S, 'fps', 24).text, /bpm 120\nfps 24\n/);
  assert.match(E.setSetting(S, 'show', 'New "name"').text, /show "New \\"name\\""/);
});
test('queries', () => {
  assert.deepEqual(E.eventNames(S).map(x => x.name), ['hello', 'world', 'dim']);
  assert.deepEqual(E.timingPath(S, L(S, 'text "World"')).map(x => x.mode), ['after']);
  assert.equal(E.explicitOptions(S, L(S, 'text "World"')).size, '40');
});
test('CRLF line endings are preserved', () => {
  const t = S.replaceAll('\n', '\r\n');
  const r = E.setOption(t, L(S, 'image "bg.jpg"'), 'duration', '1s').text;
  assert.ok(!/[^\r]\n/.test(r));
});
test('every shipped example survives a no-op round-trip and a property edit', async () => {
  const { readdir, readFile } = await import('node:fs/promises');
  for (const f of (await readdir(new URL('../examples/', import.meta.url))).filter(f => f.endsWith('.qew'))) {
    const src = await readFile(new URL('../examples/' + f, import.meta.url), 'utf8');
    const o = E.outline(src);
    assert.equal(o.raw.join(o.eol), src, f);
    const clip = o.nodes.find(n => n.kind === 'clip' && n.toks[1]?.text !== 'choose');
    if (clip) {
      const r = E.setOption(src, clip.line, 'opacity', 0.9);
      const { compileProject } = await import('../packages/loader/loader.js');
      await compileProject({ name: f, text: r.text }, { read: path => readFile(new URL('../examples/' + path, import.meta.url), 'utf8') });
    }
  }
});

test('trimClip / splitClip keep media in sync', () => {
  const src = 'size 320x180\nduration 20s\nat 2s\n  video "v.mp4" duration 8s from 1s fade out 1s\n';
  const clip = () => compileTimeline(src).clips[0];
  const c = clip();
  assert.deepEqual([c.start, c.end, c.props.from], [2, 10, 1]);
  // trim the left edge by 1.5 s: starts later, shorter, in-point moves forward by the same amount
  const a = E.trimClip(src, c, { start: 3.5 });
  const ca = compileTimeline(a.text).clips[0];
  assert.deepEqual([ca.start, ca.end, ca.props.from], [3.5, 10, 2.5]);
  // trim the right edge
  const b = E.trimClip(src, c, { end: 6 });
  const cb = compileTimeline(b.text).clips[0];
  assert.deepEqual([cb.start, cb.end, cb.props.from], [2, 6, 1]);
  // split in the middle
  const sp = E.splitClip(src, c, 6);
  const parts = compileTimeline(sp.text).clips.sort((x, y) => x.start - y.start);
  assert.equal(parts.length, 2);
  assert.deepEqual([parts[0].start, parts[0].end, parts[0].props.from], [2, 6, 1]);
  assert.deepEqual([parts[1].start, parts[1].end, parts[1].props.from], [6, 10, 5]);
  assert.equal(parts[0].transitions.out, null);
  assert.ok(parts[1].transitions.out, 'the second half keeps the fade-out');
  assert.throws(() => E.splitClip(src, c, 2), E.EditError);
});
test('split inside a relative block and with rate', () => {
  const src = 'size 320x180\nduration 30s\nat 0s\n  audio "a.mp3" duration 4s as first\nafter first + 1s\n  audio "b.mp3" duration 10s rate 2\n';
  const c = compileTimeline(src).clips.find(x => x.source === 'b.mp3');
  assert.equal(c.start, 5);
  const sp = E.splitClip(src, c, 7);
  const parts = compileTimeline(sp.text).clips.filter(x => x.source === 'b.mp3').sort((x, y) => x.start - y.start);
  assert.deepEqual([parts[0].start, parts[0].end, parts[1].start, parts[1].end], [5, 7, 7, 15]);
  assert.equal(parts[1].props.from, 4); // 2 s of timeline at rate 2
});
