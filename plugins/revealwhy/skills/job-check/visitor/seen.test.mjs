import { test } from 'node:test';
import assert from 'node:assert/strict';
import { salience, shownTo, loadOf, loadWords, candidatesOf, GLANCE } from './seen.mjs';

const vp = { vw: 390, vh: 664 };
const c = (name, o = {}) => ({ line: `button: ${name}`, name, x: 20, y: 100, w: 120, h: 40, fontPx: 16, contrast: 7, ...o });
const primary = c('Create task', { y: 120, w: 350, h: 48, contrast: 9 });
const footerLink = c('Skip for now', { y: 630, w: 70, h: 14, fontPx: 11, contrast: 1.6 });

test('a large, high-contrast control near the top outranks a small pale link at the bottom', () => {
  assert.ok(salience(primary, vp) > salience(footerLink, vp) * 2);
  // a filled button outranks a bare link of the same size, place and contrast
  assert.ok(salience({ ...footerLink, filled: true }, vp) > salience(footerLink, vp));
  // unknown contrast (a picture behind the text) is neither rewarded nor punished to the floor
  const unknown = salience({ ...primary, contrast: null }, vp);
  assert.ok(unknown < salience(primary, vp) && unknown > salience({ ...primary, contrast: 1 }, vp));
});

test('the visitor is shown controls by prominence, not by source order, and only as many as a look takes in', () => {
  const many = Array.from({ length: 30 }, (_, i) => c(`Row action ${i + 1}`, { y: 200 + i * 14, w: 60, h: 14, fontPx: 11, contrast: 3 }));
  const snap = { ...vp, scrollY: 0, words: 3, text: 'Create task Skip for now', controls: [footerLink, ...many, primary] };
  const s = shownTo(snap, { device: 'phone' });
  assert.equal(s.controls[0], 'button: Create task');
  assert.equal(s.controls.length, GLANCE.phone);
  assert.equal(s.moreControls, 32 - GLANCE.phone);
  assert.ok(!s.controls.includes('button: Skip for now'));
  assert.equal(s.text, 'Create task Skip for now');
  // a short screen is shown whole, still in order of prominence
  const few = shownTo({ ...snap, controls: [footerLink, primary] }, { device: 'phone' });
  assert.deepEqual(few.controls, ['button: Create task', 'button: Skip for now']);
  assert.equal(few.moreControls, undefined);
});

test('the load of a step is measured from the screen the visitor was looking at', () => {
  const snap = { ...vp, scrollY: 1328, words: 310, text: '', controls: [primary, ...Array.from({ length: 45 }, (_, i) => c(`Other ${i}`, { y: 10 + i * 12 })), footerLink] };
  const load = loadOf({
    snapshot: snap,
    device: 'phone',
    target: { name: 'Skip for now', box: { x: 20, y: 630, w: 70, h: 14, scrollY: 1328 } },
    screensDown: 2.95,
    previous: { x: 195, y: 300 },
    scrolled: 2.1,
  });
  assert.equal(load.controls, 47);
  assert.equal(load.words, 310);
  assert.deepEqual(
    { w: load.needed.w, h: load.needed.h, fontPx: load.needed.fontPx, contrast: load.needed.contrast, firstScreen: load.needed.firstScreen, screensDown: load.needed.screensDown, scrolled: load.needed.scrolled },
    { w: 70, h: 14, fontPx: 11, contrast: 1.6, firstScreen: false, screensDown: 2.95, scrolled: 2.1 },
  );
  assert.equal(load.needed.of, 47);
  assert.ok(load.needed.rank > GLANCE.phone);
  assert.equal(load.needed.shown, false); // it was not among the controls the visitor was given
  assert.equal(load.needed.fromTop, 0.95);
  assert.ok(load.needed.fromLastAction > 2.5 && load.needed.fromLastAction < 2.6); // 1658 px down the page from the last press
  const words = loadWords(load);
  assert.match(words, /"Skip for now" was 3\.0 screens down the page/);
  assert.match(words, /11 px text/);
  assert.match(words, /1\.6:1/);
  assert.match(words, /of 47 controls/);
  assert.match(words, /310 words/);
});

test('a pressed thing that was no listed control still gets its size and place, and unknowns stay unknown', () => {
  const snap = { ...vp, scrollY: 0, words: 12, text: '', controls: [primary] };
  const load = loadOf({ snapshot: snap, device: 'phone', target: { name: 'Read more', box: { x: 10, y: 400, w: 80, h: 18, scrollY: 0 } }, screensDown: 0.6, previous: null, scrolled: 0 });
  assert.equal(load.needed.rank, null);
  assert.equal(load.needed.contrast, null);
  assert.equal(load.needed.firstScreen, true);
  assert.equal(load.needed.fromLastAction, null);
  assert.doesNotMatch(loadWords(load), /null|undefined|NaN/);
  // no target (a scroll, a wait): the screen's own load only
  const bare = loadOf({ snapshot: snap, device: 'phone' });
  assert.deepEqual(bare, { controls: 1, words: 12 });
  assert.equal(loadWords(bare), '');
});

test('the controls that competed at a step are recorded with the one chosen, so a fork can be described afterwards', () => {
  const second = c('Import tasks', { y: 190, w: 350, h: 48, contrast: 9, filled: true });
  const snap = { ...vp, scrollY: 0, words: 20, text: '', controls: [footerLink, second, { ...primary, filled: true }] };
  const a = candidatesOf(snap, { device: 'phone', target: { box: { x: second.x, y: second.y, w: second.w, h: second.h, scrollY: 0 } } });
  assert.deepEqual(a.candidates.map((x) => x.name), ['Create task', 'Import tasks', 'Skip for now']);
  assert.deepEqual(a.candidates.map((x) => !!x.chosen), [false, true, false]);
  // without an attention model the first look is taken to land on the most prominent control, and it says so
  assert.deepEqual(a.firstLook, { x: 195, y: 144, by: 'prominence' });
  assert.equal(a.candidates[0].fromFirstLook, 0);
  assert.ok(a.candidates[2].fromFirstLook > a.candidates[1].fromFirstLook);
  for (const k of ['rank', 'salience', 'x', 'y', 'w', 'h', 'fontPx', 'contrast', 'fromFirstLook']) assert.ok(k in a.candidates[1], k);
  // a choice outside the first look is still listed (typed into by its label), with its real rank
  const many = Array.from({ length: 14 }, (_, i) => c(`Link ${i}`, { y: 200 + i * 20 }));
  const b = candidatesOf({ ...snap, controls: [...many, footerLink] }, { device: 'phone', chosenName: 'skip for now' });
  assert.equal(b.candidates.length, GLANCE.phone + 1);
  assert.deepEqual(b.candidates.at(-1).name, 'Skip for now');
  assert.equal(b.candidates.at(-1).rank, 15);
  assert.equal(b.candidates.at(-1).chosen, true);
  assert.deepEqual(candidatesOf({ ...snap, controls: [] }), { firstLook: null, candidates: [] });
});
