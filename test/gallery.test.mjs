// The examples landing page: every example listed with a thumbnail, filters, click-to-play, Studio deep links.
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { chromePath, serve, launch } from './chrome.mjs';

const ROOT = new URL('..', import.meta.url).pathname;
const LIST = JSON.parse(readFileSync(`${ROOT}examples/index.json`, 'utf8'));

test('every example has a thumbnail', () => {
  for (const e of LIST) assert.ok(existsSync(`${ROOT}examples/thumbs/${e.file.replace(/\.qew$/, '')}.jpg`), `${e.file} needs thumbs/*.jpg (node examples/make-thumbs.mjs)`);
});

test('gallery page', { skip: !chromePath() && 'Chrome not found', timeout: 60_000 }, async t => {
  const server = await serve(ROOT), chrome = await launch();
  t.after(async () => { await chrome.close(); server.close(); });
  const page = await chrome.page(`${server.url}/examples/index.html`);
  await page.viewport(1300, 900);
  const wait = cond => page.eval(`new Promise(r => { const f = () => (${cond}) ? r(true) : setTimeout(f, 100); f(); })`);
  await wait(`document.querySelectorAll('.card').length`);
  const r = await page.eval(`(async () => {
    // Validate every thumbnail, including lazy images below the viewport as the gallery grows.
    for (const image of document.images) image.loading = 'eager';
    await Promise.all([...document.images].map(i => i.complete ? 0 : new Promise(r => { i.onload = i.onerror = r; })));
    const cards = [...document.querySelectorAll('.card')];
    return { n: cards.length, titles: cards.map(c => c.querySelector('h2').textContent), broken: [...document.images].filter(i => !i.naturalWidth).length,
      noText: cards.filter(c => !c.querySelector('p').textContent.trim()).length, chips: [...document.querySelectorAll('.chip')].map(c => c.textContent),
      studio: cards[0].querySelector('.links a').getAttribute('href') };
  })()`);
  assert.equal(r.n, LIST.length);
  assert.deepEqual(r.titles, LIST.map(e => e.title));
  assert.equal(r.broken, 0);
  assert.equal(r.noText, 0);
  assert.deepEqual(r.chips, ['All', ...new Set(LIST.map(e => e.category))]);
  assert.equal(r.studio, `../packages/studio/index.html?example=${encodeURIComponent(LIST[0].file)}`);

  const cat = LIST.find(e => e.category !== LIST[0].category).category;
  assert.equal(await page.eval(`(() => { [...document.querySelectorAll('.chip')].find(c => c.textContent === ${JSON.stringify(cat)}).click(); return document.querySelectorAll('.card').length; })()`), LIST.filter(e => e.category === cat).length);
  assert.deepEqual(await page.eval(`(() => { document.querySelector('.chip').click(); const q = document.getElementById('q'); q.value = 'zzzz-nothing'; q.dispatchEvent(new Event('input')); return [document.querySelectorAll('.card').length, !document.getElementById('empty').hidden]; })()`), [0, true]);
  assert.equal(await page.eval(`(() => { const q = document.getElementById('q'); q.value = 'kiosk'; q.dispatchEvent(new Event('input')); return document.querySelectorAll('.card').length > 0; })()`), true);
  await page.eval(`(() => { const q = document.getElementById('q'); q.value = ''; q.dispatchEvent(new Event('input')); })()`);

  assert.equal(await page.eval(`!!document.querySelector('qew-playground')`), false, 'no playground (so no media or editor) before an example is opened');
  await page.eval(`document.querySelector('.shot').click()`);
  await wait(`document.querySelector('qew-playground')?.duration > 0`);
  assert.equal(await page.eval(`document.querySelectorAll('qew-playground').length`), 1);
  assert.equal(await page.eval(`document.querySelector('.card.open h2').textContent`), LIST[0].title);

  // editable source, experiments from the manifest, and only one playground at a time
  const ex = await page.eval(`(async () => { const pg = document.querySelector('qew-playground'); const sleep = ms => new Promise(r => setTimeout(r, ms));
    const buttons = [...pg.shadowRoot.querySelectorAll('.exp button[data-i]')].map(b => b.textContent);
    pg.shadowRoot.querySelector('.exp button[data-i="0"]').click(); await sleep(500);
    const changed = pg.source !== (await (await fetch(${JSON.stringify(LIST[0].file)})).text());
    document.querySelectorAll('.card .shot')[1].click(); await sleep(200);
    return { buttons, changed, n: document.querySelectorAll('qew-playground').length, hash: location.hash, studio: !!pg.shadowRoot.querySelector('.toolbar') }; })()`);
  assert.deepEqual(ex.buttons, LIST[0].experiments.map(x => x.label));
  assert.ok(ex.changed, 'an experiment edits the source');
  assert.equal(ex.n, 1, 'opening another example removes the first playground');
  assert.equal(ex.hash, `#pg=${LIST[1].file.replace(/\.qew$/, '')}`);
});
