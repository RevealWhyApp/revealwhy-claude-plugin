import assert from 'node:assert/strict';
import test from 'node:test';
import zlib from 'node:zlib';
import {
  anchorOf, buildMarkOf, recordedCause, classifyInterruption, deviceOfViewport, doneWhenSupport, doneWhenWitness, frameCheck, parseDoneWhen, pathKey, pluginInfo,
} from './witness.mjs';

// a real PNG (8-bit RGBA, filter 0 on every row) from a pixel function, so the check reads what Chromium writes
function png(width, height, at) {
  const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc = (b) => { let c = 0xffffffff; for (const x of b) c = crcTable[(c ^ x) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (type, data) => { const head = Buffer.alloc(4); head.writeUInt32BE(data.length); const body = Buffer.concat([Buffer.from(type), data]); const tail = Buffer.alloc(4); tail.writeUInt32BE(crc(body)); return Buffer.concat([head, body, tail]); };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(width, 0); ihdr.writeUInt32BE(height, 4); ihdr[8] = 8; ihdr[9] = 6;
  const raw = Buffer.alloc(height * (1 + width * 4));
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) { const [r, g, b] = at(x, y); raw.set([r, g, b, 255], y * (1 + width * 4) + 1 + x * 4); }
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

test('done-when: an item counts from the first step it is on screen, and says whether it was there at the start', () => {
  const w = doneWhenWitness(['Task saved', 'Sign in']);
  assert.deepEqual(w.see(1, 'Welcome. Sign in or create an account'), [false, true]);
  assert.deepEqual(w.see(2, 'New task'), [false, false]);
  assert.deepEqual(w.see(5, 'Your tasks\n  TASK   saved. '), [true, false]);
  w.see(6, 'Task saved again');
  assert.deepEqual(w.record(), [{ step: 5, onScreenAtStart: false }, { step: 1, onScreenAtStart: true }]);
});

test('done-when: words never on screen stay null, and no items means no record', () => {
  const w = doneWhenWitness(['Invitation sent']);
  w.see(1, 'Home');
  w.see(2, 'Invite a teammate');
  assert.deepEqual(w.record(), [null]);
  assert.equal(doneWhenWitness([]).record(), null);
  assert.deepEqual(doneWhenWitness([]).see(1, 'anything'), null);
});

test('done-when: the setting is a JSON list of plain words, and anything else is refused', () => {
  assert.deepEqual(parseDoneWhen('["Task saved"," Link copied "]'), { items: ['Task saved', 'Link copied'] });
  assert.deepEqual(parseDoneWhen(undefined), { items: [] });
  assert.match(parseDoneWhen('Task saved').error, /JSON list/);
  assert.match(parseDoneWhen('[""]').error, /JSON list/);
  assert.match(parseDoneWhen('[1]').error, /JSON list/);
});

test('done-when support: done needs every item seen after the start, on the same words the list holds', () => {
  const items = ['Task saved'];
  assert.equal(doneWhenSupport({ items, seen: [{ step: 4, onScreenAtStart: false }] }, items).ok, true);
  assert.match(doneWhenSupport({ items, seen: [null] }, items).why, /never appeared/);
  assert.match(doneWhenSupport({ items, seen: [{ step: 1, onScreenAtStart: true }] }, items).why, /already on the screen at the start/);
  assert.match(doneWhenSupport(null, items).why, /no record/);
  assert.match(doneWhenSupport({ items: ['Other words'], seen: [{ step: 2, onScreenAtStart: false }] }, items).why, /not the words of the journey/);
  assert.match(doneWhenSupport({ items: [], seen: null }, []).why, /no done-when words/);
});

test('frame check: one flat colour is flat, a screen with content is ok, and bytes that are no picture are flat', () => {
  assert.equal(frameCheck(png(200, 120, () => [255, 255, 255])), 'flat');
  assert.equal(frameCheck(png(200, 120, () => [17, 17, 17])), 'flat');
  // a compressed size alone cannot tell these apart: both are a few hundred bytes
  assert.equal(frameCheck(png(200, 120, (x, y) => (x > 20 && x < 120 && y > 30 && y < 50 ? [20, 20, 20] : [255, 255, 255]))), 'ok');
  // a few stray pixels (a caret, a 1px border corner) are still a flat frame
  assert.equal(frameCheck(png(200, 120, (x, y) => (x === 3 && y === 3 ? [0, 0, 0] : [255, 255, 255]))), 'flat');
  assert.equal(frameCheck(Buffer.from('not a png')), 'flat');
  assert.equal(frameCheck(null), 'flat');
});

test('build mark: the entry scripts and the version tag, the same for the same build whatever their order', () => {
  const a = '<html><head><meta name="version" content="1.4.2"><script type="module" src="/assets/index-abc123.js"></script><script src=/static/app.js></script></head></html>';
  const b = '<html><head><script src="/static/app.js"></script><meta content="1.4.2" name="version"><script type="module" src="/assets/index-abc123.js"></script></head></html>';
  const c = a.replace('index-abc123', 'index-def456');
  assert.match(buildMarkOf(a, 'https://x.test/'), /^[0-9a-f]{16}$/);
  assert.equal(buildMarkOf(a, 'https://x.test/'), buildMarkOf(b, 'https://x.test/'));
  assert.notEqual(buildMarkOf(a, 'https://x.test/'), buildMarkOf(c, 'https://x.test/'));
  // a query that only busts a cache is part of the address a build ships; a page with nothing to hash has no mark
  assert.notEqual(buildMarkOf('<script src="/a.js?v=1"></script>', 'https://x.test/'), buildMarkOf('<script src="/a.js?v=2"></script>', 'https://x.test/'));
  assert.equal(buildMarkOf('<html><body>Hello</body></html>', 'https://x.test/'), null);
  assert.equal(buildMarkOf('', 'https://x.test/'), null);
});

test('interruption: one code, chosen by what the driver recorded, and none when the product or the visitor ended the walk', () => {
  const base = { preflight: { start: { ok: true } }, endProbe: { ok: true }, build: { mark: 'a', markAtEnd: 'a' }, signIn: { tried: 0, failed: false }, sessionLost: false, budget: false, guardStopNearEnd: false, stopAsked: false };
  assert.equal(classifyInterruption(base), null);
  assert.equal(classifyInterruption({ ...base, preflight: { start: { ok: false } } }), 'site_unreachable');
  assert.equal(classifyInterruption({ ...base, endProbe: { ok: false } }), 'site_unreachable');
  assert.equal(classifyInterruption({ ...base, build: { mark: 'a', markAtEnd: 'b' } }), 'build_changed');
  assert.equal(classifyInterruption({ ...base, build: { mark: 'a', markAtEnd: null } }), null);
  assert.equal(classifyInterruption({ ...base, signIn: { tried: 1, failed: true } }), 'sign_in_failed');
  assert.equal(classifyInterruption({ ...base, sessionLost: true }), 'session_expired');
  assert.equal(classifyInterruption({ ...base, budget: true }), 'budget');
  assert.equal(classifyInterruption({ ...base, guardStopNearEnd: true }), 'our_guard');
  assert.equal(classifyInterruption({ ...base, stopAsked: true }), 'our_guard');
  // the site being down explains everything after it
  assert.equal(classifyInterruption({ ...base, preflight: { start: { ok: false } }, budget: true, signIn: { tried: 1, failed: true } }), 'site_unreachable');
});

test('anchor: the kind, the screen the control was on (ids taken out) and the pressed control, from the log line', () => {
  assert.equal(pathKey('https://x.test/projects/42/tasks/9f8b7c6d-1234-4abc-9def-001122334455/edit?tab=1#top'), '/projects/:id/tasks/:id/edit');
  assert.equal(pathKey('/tasks/'), '/tasks');
  assert.equal(pathKey(''), '');
  assert.deepEqual(anchorOf('no_effect', { action: 'click', name: '  Save   changes ', pathBefore: '/tasks/17/edit', screen: 'https://x.test/tasks/17' }), { kind: 'no_effect', path: '/tasks/:id/edit', control: 'Save changes' });
  assert.deepEqual(anchorOf('dead_end', { action: 'type', label: 'Due date', screen: 'https://x.test/tasks/new' }), { kind: 'dead_end', path: '/tasks/new', control: 'Due date' });
  assert.deepEqual(anchorOf('misread_word', { action: 'look', screen: 'https://x.test/plan' }), { kind: 'misread_word', path: '/plan', control: null });
  assert.equal(anchorOf('dead_end', null), null);
});

test('a give-up has a recorded cause only when the driver measured one near the stop step', () => {
  const step = (line, o = {}) => ({ line, action: 'click', name: 'Save', result: 'done', screenChanged: true, ...o });
  const walked = [step(1, { action: 'start' }), step(2), step(3), step(4), step(5)];
  // the visitor's own account alone ("could not find it") is no recorded cause, and never-seen done-when words are true of every not done
  assert.equal(recordedCause(walked, 5, null), null);
  assert.equal(recordedCause(walked, 5, { gaveUp: null }), null);
  // a give-up on patience alone is the visitor's behaviour, not a fact about the product: a second visitor walks
  const gave = { measure: 'screensSearching', kind: 'did_not_find', value: 3.5, limit: 3, step: 5 };
  const scrolled = [...walked.slice(0, 3), step(4, { action: 'scroll', screenChanged: false }), { line: 5, action: 'scroll', result: 'refused', gaveUp: gave }];
  assert.equal(recordedCause(scrolled, 5, { gaveUp: gave }), null);
  assert.equal(recordedCause(scrolled, 5, null), null);
  // the exceptions, each a recorded product cause, stand on one walk
  assert.deepEqual(recordedCause(scrolled, 5, { gaveUp: { ...gave, covered: [{ control: 'Save', by: { kind: 'consent', words: 'We use cookies' } }] } }), { cause: 'covered_control', step: 5, control: 'Save', by: 'consent' });
  const pressed = [...walked.slice(0, 3), step(4, { action: 'click', screenChanged: false }), { line: 5, action: 'click', result: 'refused', gaveUp: { ...gave, measure: 'noProgress' } }];
  assert.deepEqual(recordedCause(pressed, 5, null), { cause: 'press_changed_nothing', step: 4 });
  assert.deepEqual(recordedCause([...walked.slice(0, 3), step(4, { serverSaid: ['POST /api/tasks: the server said 500'] }), { line: 5, action: 'click', result: 'refused', gaveUp: gave }], 5, null), { cause: 'server_answer', step: 4, status: 500 });
  assert.deepEqual(recordedCause([...walked.slice(0, 3), step(4, { result: 'not done (timed out)' }), { line: 5, action: 'click', result: 'refused', gaveUp: gave }], 5, null), { cause: 'timed_out', step: 4 });
  // a done the visitor believed in, with the success never shown, is the driver's own record
  assert.deepEqual(recordedCause(walked, 5, null, { believedDone: true }), { cause: 'success_never_shown', step: 5 });
  assert.deepEqual(recordedCause([...walked.slice(0, 4), step(5, { result: 'covered', coveredBy: { kind: 'consent' } })], 5, null), { cause: 'covered_control', step: 5 });
  assert.deepEqual(recordedCause([...walked.slice(0, 3), step(4, { serverSaid: ['POST /api/tasks: the server said 500'] }), step(5)], 5, null), { cause: 'server_answer', step: 4, status: 500 });
  assert.equal(recordedCause([...walked.slice(0, 4), step(5, { serverSaid: ['POST /api/tasks: the server said 201'] })], 5, null), null);
  assert.deepEqual(recordedCause([...walked.slice(0, 4), step(5, { screenChanged: false })], 5, null), { cause: 'press_changed_nothing', step: 5 });
  assert.deepEqual(recordedCause([...walked.slice(0, 4), step(5, { result: 'not done (timed out)' })], 5, null), { cause: 'timed_out', step: 5 });
  // a look that changed nothing is no press, and a fact far before the stop step is not its cause
  assert.equal(recordedCause([...walked.slice(0, 4), step(5, { action: 'look', screenChanged: false })], 5, null), null);
  assert.equal(recordedCause([step(1, { serverSaid: ['GET /x: the server said 500'] }), step(2), step(3), step(4), step(5)], 5, null), null);
  assert.equal(recordedCause(walked, null, null), null);
});

test('the measured viewport names the device, and the plugin names itself from its own manifest', () => {
  assert.equal(deviceOfViewport({ width: 390, height: 664 }), 'phone');
  assert.equal(deviceOfViewport({ width: 810, height: 1080 }), 'tablet');
  assert.equal(deviceOfViewport({ width: 1366, height: 650 }), 'computer');
  assert.equal(deviceOfViewport(null), null);
  const p = pluginInfo();
  assert.equal(p.name, 'revealwhy');
  assert.match(p.version, /^\d+\.\d+\.\d+$/);
});
