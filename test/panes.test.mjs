import test from 'node:test';
import assert from 'node:assert/strict';
import { chromePath, serve, launch } from './chrome.mjs';

const ROOT = new URL('..', import.meta.url).pathname;
const SOURCE = `size 640x360
duration 8s
track a_very_long_track_name_that_should_be_truncated layer 1234
track second_long_track_name layer 2
text "A" on track a_very_long_track_name_that_should_be_truncated duration 8s
text "B" on track second_long_track_name duration 8s
`;
const ready = page => page.eval(`new Promise(r => { const check = () => window.qewStudio?.timeline ? requestAnimationFrame(() => requestAnimationFrame(r)) : setTimeout(check, 20); check(); })`);
const settled = page => page.eval('new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))');
const rect = (page, selector) => page.eval(`(() => { const r = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect(); return { x:r.x, y:r.y, width:r.width, height:r.height }; })()`);
const key = (page, id, key, shiftKey = false) => page.eval(`document.getElementById('${id}').dispatchEvent(new KeyboardEvent('keydown', { key:'${key}', shiftKey:${shiftKey}, bubbles:true }))`);
async function drag(page, selector, dx, dy, cancel = false) {
  const r = await rect(page,selector), x = r.x + r.width / 2, y = r.y + r.height / 2;
  await page.mouse('mouseMoved',x,y);
  await page.mouse('mousePressed',x,y,{button:'left',buttons:1,clickCount:1});
  await page.mouse('mouseMoved',x+dx,y+dy,{button:'left',buttons:1});
  if (cancel) await key(page,selector.slice(1),'Escape');
  await page.mouse('mouseReleased',x+dx,y+dy,{button:'left',clickCount:1});
  await settled(page);
}

test('Studio workspace panes and compact timeline labels', { skip: !chromePath() && 'Chrome not found', timeout: 30_000 }, async t => {
  const server = await serve(ROOT), chrome = await launch();
  t.after(async () => { await chrome.close(); server.close(); });
  const url = server.url+'/packages/studio/';
  let page = await chrome.page(url); await page.viewport(1500,1000); await ready(page);
  await page.eval(`window.qewStudio.setSource(${JSON.stringify(SOURCE)},location.origin+'/test-panes.qew')`); await settled(page);

  await t.test('native dragging resizes all three splits while the preview stays inside its pane', async () => {
    const source=await rect(page,'#source-pane'), preview=await rect(page,'#preview-pane'), inspector=await rect(page,'#inspector');
    await drag(page,'#source-divider',-140,0);
    assert.ok(Math.abs((await rect(page,'#source-pane')).width-source.width+140)<2);
    await drag(page,'#preview-divider',0,80);
    assert.ok(Math.abs((await rect(page,'#preview-pane')).height-preview.height-80)<2);
    await drag(page,'#inspector-divider',-70,0);
    assert.ok(Math.abs((await rect(page,'#inspector')).width-inspector.width-70)<2);
    const box=await rect(page,'#preview'), pane=await rect(page,'.previewwrap');
    assert.ok(box.width>100 && box.height>80);
    assert.ok(box.height<=pane.height && box.width<=pane.width);
    assert.equal(await page.eval('document.querySelector("#editor").value'),SOURCE);
    await drag(page,'#source-divider',100,0,true);
    assert.ok(Math.abs((await rect(page,'#source-pane')).width-source.width+140)<2,'Escape restores the starting size');
  });

  await t.test('track names and metadata stay on two lines without stretching lanes', async () => {
    const rows=await page.eval(`[...document.querySelectorAll('.trow')].map(row => {
      const label=row.querySelector('.tname'), title=row.querySelector('.track-title'), bar=row.querySelector('.bar');
      return {height:row.getBoundingClientRect().height,labelHeight:label.clientHeight,bar:bar.clientHeight,title:title.textContent,tooltip:label.title,truncated:title.scrollWidth>title.clientWidth,wrap:getComputedStyle(label.querySelector('small')).whiteSpace};
    })`);
    assert.equal(rows.length,2);
    assert.ok(rows.some(r=>r.truncated));
    for(const row of rows) {
      assert.ok(row.height<=30,JSON.stringify(row)); assert.equal(row.labelHeight,28);
      assert.ok(row.tooltip.includes(row.title)); assert.equal(row.wrap,'nowrap');
    }
  });

  await t.test('sidebar collapse and pane sizes persist; revealing source reopens it without changing playback', async () => {
    await page.eval('window.qewStudio.player.seek(2); document.querySelector("#toggle-source").click()'); await settled(page);
    assert.equal(await page.eval('document.querySelector("#source-pane").hidden'),true);
    assert.equal(await page.eval('document.querySelector("#toggle-source").getAttribute("aria-expanded")'),'false');
    assert.equal((await rect(page,'main')).width,1500);
    assert.equal(await page.eval('window.qewStudio.player.currentTime'),2);
    assert.equal(await page.eval('document.querySelector("#editor").value'),SOURCE);
    await page.eval('window.qewStudio.editor.select(5); [...document.querySelectorAll("#inspector button")].find(b=>b.textContent==="Show in source").click()'); await settled(page);
    assert.equal(await page.eval('document.querySelector("#source-pane").hidden'),false);
    assert.equal(await page.eval('window.qewStudio.player.currentTime'),2);
    const before = await rect(page,'#source-pane');
    await page.eval('document.querySelector("#toggle-source").click()');
    await page.close(); page=await chrome.page(url); await page.viewport(1500,1000); await ready(page);
    assert.equal(await page.eval('document.querySelector("#source-pane").hidden'),true);
    await page.eval('document.querySelector("#toggle-source").click()'); await settled(page);
    assert.ok(Math.abs((await rect(page,'#source-pane')).width-before.width)<2);
  });

  await t.test('keyboard resizing, reset and responsive stacking remain usable', async () => {
    const before=await rect(page,'#source-pane');
    await key(page,'source-divider','ArrowRight',true); await settled(page);
    assert.ok(Math.abs((await rect(page,'#source-pane')).width-before.width-40)<2);
    await page.eval('document.querySelector("#source-divider").dispatchEvent(new MouseEvent("dblclick"))'); await settled(page);
    assert.ok(Math.abs((await rect(page,'#source-pane')).width-570)<2);
    await key(page,'inspector-divider','End'); await settled(page);
    assert.ok((await rect(page,'#timeline')).width>=155);
    await page.viewport(600,900); await settled(page);
    assert.equal(await page.eval('document.querySelector("#source-divider").getAttribute("aria-orientation")'),'horizontal');
    const source=await rect(page,'#source-pane');
    await key(page,'source-divider','ArrowDown'); await settled(page);
    assert.ok(Math.abs((await rect(page,'#source-pane')).height-source.height-10)<2);
    await page.eval('document.querySelector("#toggle-source").click()'); await settled(page);
    await page.viewport(400,900); await settled(page);
    assert.equal(await page.eval('document.documentElement.scrollWidth<=innerWidth'),true);
    assert.equal((await rect(page,'main')).x,0);
    assert.equal(await page.eval('document.querySelector("#inspector-divider").getAttribute("aria-orientation")'),'horizontal');
    assert.ok((await rect(page,'.bar')).width>100,'stacked inspector leaves room for timeline clips');
    assert.ok((await rect(page,'#timeline')).height>=120,'timeline retains usable height on narrow screens');
    const inspector=await rect(page,'#inspector');
    await key(page,'inspector-divider','ArrowUp'); await settled(page);
    assert.ok((await rect(page,'#inspector')).height>=inspector.height);
  });
});
