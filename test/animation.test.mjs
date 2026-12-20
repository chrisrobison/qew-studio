import test from 'node:test';
import assert from 'node:assert/strict';
import { compileTimeline, evaluate, parse, easeProgress } from '../packages/core/index.js';
import { compileProject } from '../packages/loader/loader.js';
import * as E from '../packages/core/edit.js';
import { ProjectSources, componentView } from '../packages/studio/project.js';

const HEAD = 'size 640x360\nbpm 120\nduration 10s\n';
const SOURCE = HEAD + `at 2s
  text "Motion" duration 6s position center
    animate position
      0s -10% 50%
      2s 70% 30% ease-out
    animate scale
      0s 0
      2s 2 ease-in
    animate rotation
      0s 0
      2s 360 ease-in-out
    animate opacity
      0s 0
      2s 1
`;
const near = (a,b) => assert.ok(Math.abs(a-b) < 1e-10, `${a} != ${b}`);

test('all four curves evaluate deterministically in clip-local time without mutating IR', () => {
  const timeline = compileTimeline(SOURCE), original = JSON.stringify(timeline);
  const layer = evaluate(timeline, 3).layers[0];
  assert.deepEqual(layer.motion, { position: { x: 50, y: 35 }, scale: .5, rotation: 180 });
  assert.equal(layer.opacity, .5);
  evaluate(timeline, 7); evaluate(timeline, 2);
  assert.deepEqual(evaluate(timeline, 3).layers[0], layer);
  assert.equal(JSON.stringify(timeline), original);
  assert.equal(evaluate(timeline, 1).layers.length, 0);
  assert.equal(evaluate(timeline, 8).layers.length, 0);
  assert.equal(evaluate(timeline, 6).layers[0].props.rotation, 360);
});

test('easing is quadratic, incoming to the next keyframe, with endpoint holds', () => {
  assert.deepEqual(['linear','ease-in','ease-out','ease-in-out'].map(e => easeProgress(.25,e)), [.25,.0625,.4375,.125]);
  assert.equal(easeProgress(.75,'ease-in-out'), .875);
  const t = compileTimeline(HEAD + 'text "x"\n  animate scale\n    1s 1 ease-out\n    3s 3 ease-in');
  assert.equal(evaluate(t,0).layers[0].props.scale,1);
  assert.equal(evaluate(t,2).layers[0].props.scale,1.5);
  assert.equal(evaluate(t,9).layers[0].props.scale,3);
});

test('opacity animation composes with clip fades and track automation; video volume is independent', () => {
  const t=compileTimeline(HEAD+'video "a.mp4" duration 8s opacity .1 volume .8 fade in 2s\n  animate opacity\n    0s .8\nfade background to .5 over 2s');
  const l=evaluate(t,1).layers[0];
  near(l.opacity,.8 * .5 * .75); near(l.volume,.8 * .5 * .75);
});

test('negative pre-roll, spaced time units, bars and compile-time references', () => {
  const t=compileTimeline(HEAD+'param start 1bar\nparam amount 2\ntext "x" size $amount\n  animate scale\n    -1 bar 0\n    $start $amount ease-out');
  near(t.clips[0].animations[0].keyframes[0].time,-2);
  near(evaluate(t,0).layers[0].props.scale,1.5);
  const tiny=compileTimeline(HEAD+'param n .0000001\ntext "x"\n  animate scale\n    0s $n');
  assert.equal(evaluate(tiny,0).layers[0].props.scale,.0000001);
});

test('component instances and repeated sequences keep their own local curves', async () => {
  const main=HEAD+'include "card.qew" as card\nat 2s\n  display card as a\n    param target 2\nat 5s\n  display card as b\n    param target 4';
  const module='param target 1\ntext "Card" duration 3s\n  animate scale\n    0s 0\n    2s $target';
  const project=await compileProject({name:'main.qew',text:main},{read:async ()=>module});
  assert.equal(evaluate(project.timeline,3).layers[0].props.scale,1);
  assert.equal(evaluate(project.timeline,6).layers[0].props.scale,2);
  assert.equal(project.timeline.clips[0].file,'card.qew');
  const sources = new ProjectSources(main, 'https://example.test/main.qew'); sources.set('card.qew', module);
  const snapshot = sources.snapshot(), view = componentView(project.timeline, project.timeline.components[0].id);
  sources.set('card.qew', E.setKeyframe(module, view.clips[0].line, 'scale', 1, { easing: 'ease-out' }).text);
  const changed = sources.compile();
  assert.equal(evaluate(changed,3).layers[0].props.scale,1.5);
  assert.equal(evaluate(changed,6).layers[0].props.scale,3);
  assert.equal(sources.get(),main);
  sources.restore(snapshot); assert.deepEqual(sources.compile(),project.timeline);
  const t=compileTimeline(HEAD+'sequence pulse(n)\n  text "x" duration 1s\n    animate scale\n      0s 0\n      1s $n\nevery 2s\n  use pulse(4)');
  assert.equal(evaluate(t,4.5).layers[0].props.scale,2);
});

test('rejects malformed, duplicate, unsupported, unsorted and runtime keyframes with source lines', () => {
  for (const [src,pattern] of [
    ['text "x"\n  animate x\n    0s 1', /expected animate/],
    ['audio "a.wav"\n  animate scale\n    0s 1', /audio clips/],
    ['text "x"\n  animate scale', /at least one/],
    ['text "x"\n  animate scale\n    0s 1\n  animate scale\n    1s 2', /duplicate animation/],
    ['text "x"\n  animate scale\n    1s 1\n    1s 2', /strictly increasing/],
    ['text "x"\n  animate scale\n    2s 1\n    1s 2', /strictly increasing/],
    ['text "x"\n  animate opacity\n    0s 1.1', /between 0 and 1/],
    ['text "x"\n  animate scale\n    0s -1', /non-negative/],
    ['text "x"\n  animate rotation\n    0s NaN', /finite number/],
    ['text "x"\n  animate position\n    0s 50 50%', /X% Y%/],
    ['text "x"\n  animate opacity\n    0s 1 bounce', /easing/],
    ['text "x" scroll 30\n  animate position\n    0s 50% 50%', /scroll/],
    ['var n 1\ntext "x"\n  animate scale\n    0s $n', /compile-time/],
  ]) assert.throws(()=>compileTimeline(HEAD+src),pattern,src);
  assert.throws(()=>parse(HEAD+'text "x"\n  animate scale\n    0s 1\n      1s 2'), /indent|expected/);
});

test('source edits preserve comments, references and CRLF, validate, and remove empty blocks', () => {
  let s=HEAD+'param x 1\ntext "x" duration 4s\n  animate scale\n    0s $x # keep\n    4s 2 ease-out # end\n';
  const line=5;
  s=E.setKeyframe(s,line,'scale',0,{easing:'ease-in'}).text;
  assert.match(s,/0s \$x ease-in # keep/);
  s=E.addKeyframe(s,line,'scale',{time:'2s',value:1.5}).text;
  assert.equal(compileTimeline(s).clips[0].animations[0].keyframes.length,3);
  assert.throws(()=>E.setKeyframe(s,line,'scale',1,{time:'5s'}),/strictly increasing/);
  s=E.deleteKeyframe(s,line,'scale',1).text;
  s=s.replaceAll('\n','\r\n');
  s=E.setKeyframe(s,line,'scale',1,{value:3}).text;
  assert.match(s,/4s 3 ease-out # end\r\n/);
  s=E.deleteKeyframe(s,line,'scale',1).text;
  s=E.deleteKeyframe(s,line,'scale',0).text;
  assert.doesNotMatch(s,/animate/);
  assert.equal(compileTimeline(s).clips[0].props.scale,undefined);
});

test('moving carries motion; trims and splits preserve eased values at every retained instant', () => {
  const t=compileTimeline(SOURCE), clip=t.clips[0];
  const trim=compileTimeline(E.trimClip(SOURCE,clip,{start:3}).text);
  const split=compileTimeline(E.splitClip(SOURCE,clip,3).text);
  const moved=compileTimeline(E.moveNode(SOURCE,clip.line,1).text);
  for(const time of [3,3.123456,3.5,4,7.5]) {
    const original=evaluate(t,time).layers[0];
    assert.deepEqual(evaluate(trim,time).layers[0].motion,original.motion);
    assert.deepEqual(evaluate(split,time).layers[0].motion,original.motion);
    assert.deepEqual(evaluate(moved,time+1).layers[0].motion,original.motion);
  }
});

test('trimming retains sub-millisecond key times as valid decimal literals', () => {
  const source = HEAD + 'text "x" duration 4s\n  animate scale\n    1.0000001s 0\n    2s 1';
  const original = compileTimeline(source), trimmed = compileTimeline(E.trimClip(source,original.clips[0],{start:1}).text);
  near(trimmed.clips[0].animations[0].keyframes[0].time, .0000001);
  near(evaluate(original,1.5).layers[0].props.scale,evaluate(trimmed,1.5).layers[0].props.scale);
});
