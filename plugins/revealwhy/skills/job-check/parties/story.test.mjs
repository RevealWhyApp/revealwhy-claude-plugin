import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { observed, storyOf, compareStories, handoversOf, storiesOfRun, framesOfStories, masked, STORY_SCHEMA } from './story.mjs';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'story-'));
const frame = (name) => {
  const f = path.join(dir, name);
  fs.writeFileSync(f, 'png');
  return f;
};
const REF = 'RW-ab12cd';
const plan = {
  scenario: { id: 'onboarding', name: 'Hotel onboarding' },
  variant: { id: 'delegated', say: 'The contact passes one section on' },
  site: 'http://127.0.0.1:8085',
  run: 'r1',
  roles: [{ id: 'operator', who: 'Operator' }, { id: 'contact', who: 'Hotel contact' }, { id: 'colleague', who: 'Colleague' }],
  legs: [
    { id: 'L1', role: 'operator', device: 'computer' },
    { id: 'L2', role: 'contact', device: 'computer', after: 'L1' },
    { id: 'L3', role: 'colleague', device: 'computer', after: 'L2' },
    { id: 'L9', role: 'operator', device: 'computer' },
  ],
  handovers: [
    { id: 'L2', from: 'L1', to: 'L2', fromRole: 'operator', toRole: 'contact', gives: 'invite', channel: 'mailbox_page', withinSeconds: 60, reference: REF },
    { id: 'L3', from: 'L2', to: 'L3', fromRole: 'contact', toRole: 'colleague', gives: 'invite', channel: 'mailbox_page', withinSeconds: 60, reference: REF },
  ],
};
const at = (s) => new Date(Date.UTC(2026, 11, 21, 10, 0, s)).toISOString();
const leg = (id, s, finished = 'yes', extra = {}) => [
  { kind: 'leg_started', leg: id, at: at(s) },
  { kind: 'leg_ended', leg: id, at: at(s + 5), finished, understood: 'not_checked', by: 'agent', steps: 4, ...extra },
];
const left = (h, s, text = `Workspace ${REF}`) => observed({ handover: plan.handovers.find((x) => x.id === h), side: 'left', text, frame: frame(`${h}-left.png`), at: at(s), screen: '/app/settings' });
const arrived = (h, s, text = `You are invited to ${REF}`) => observed({ handover: plan.handovers.find((x) => x.id === h), side: 'arrived', text, frame: frame(`${h}-in.png`), at: at(s), screen: '/inbox', by: 'mailbox' });

test('a handover arrived only with the same reference and a frame on both sides, and the time between', () => {
  const s = storyOf(plan, [...leg('L1', 0), left('L2', 6), arrived('L2', 9), ...leg('L2', 10), left('L3', 16), arrived('L3', 20), ...leg('L3', 21), ...leg('L9', 30)]);
  assert.equal(s.schema, STORY_SCHEMA);
  const h = s.line.find((x) => x.kind === 'handover' && x.id === 'L2');
  assert.equal(h.answer, 'arrived');
  assert.equal(h.seconds, 3);
  assert.ok(h.sent.frame && h.received.frame && h.sent.sawReference && h.received.sawReference);
  assert.deepEqual([h.arrived, h.finished, h.understood, h.failed, h.differed], [true, true, null, null, null]);
  assert.equal(s.state, 'Done');
  assert.equal(s.brokeAt, null);
  assert.deepEqual(s.answers, { arrived: 'yes', finished: 'yes', understood: 'not_checked' });
});

test('the story never holds the reference, an address or the screen text', () => {
  const s = storyOf(plan, [...leg('L1', 0), left('L2', 6, `to contact-1-x@test.revealwhy.com ${REF}`), arrived('L2', 9)]);
  const json = JSON.stringify(s);
  assert.ok(!json.includes(REF) && !json.includes('@') && !json.includes('invited'));
  assert.match(s.line.find((x) => x.kind === 'handover').reference.sha256, /^[a-f0-9]{12}$/);
});

test('a pressed button is not a departure: without the reference on the sender\'s screen nothing shows it left', () => {
  const s = storyOf(plan, [...leg('L1', 0), left('L2', 6, 'Your workspace is ready')]);
  const h = s.line.find((x) => x.kind === 'handover' && x.id === 'L2');
  assert.deepEqual([h.answer, h.differed, h.arrived], ['could_not_tell', 'not_sent', null]);
  assert.match(h.reason, /sender/);
  // the receiver holding the same reference is an arrival all the same; only the time between is unknown
  const got = storyOf(plan, [...leg('L1', 0), left('L2', 6, 'Your workspace is ready'), arrived('L2', 9)]);
  const g = got.line.find((x) => x.kind === 'handover' && x.id === 'L2');
  assert.deepEqual([g.answer, g.seconds, g.sent.sawReference], ['arrived', null, false]);
});

test('a side we cannot look at is Could not tell with its reason, and it never holds the next side back', () => {
  const s = storyOf(plan, [...leg('L1', 0), left('L2', 6), { kind: 'unproven', handover: 'L2', at: at(8), reason: 'no reader for run mailboxes on this machine' }, ...leg('L2', 10), ...leg('L9', 30)]);
  const byId = (k, id) => s.line.find((x) => x.kind === k && x.id === id);
  assert.equal(byId('handover', 'L2').answer, 'could_not_tell');
  assert.equal(byId('handover', 'L2').reason, 'no reader for run mailboxes on this machine');
  assert.equal(byId('handover', 'L2').arrived, null);
  assert.equal(byId('leg', 'L2').state, 'Done'); // the next side ran anyway
  assert.equal(byId('leg', 'L9').state, 'Done');
  assert.equal(s.state, 'Could not tell');
  assert.deepEqual({ kind: s.brokeAt.kind, id: s.brokeAt.id, role: s.brokeAt.role, lost: s.brokeAt.lostInHandover }, { kind: 'handover', id: 'L2', role: 'contact', lost: false });
  assert.equal(s.answers.arrived, 'could_not_tell');
});

test('a side that did not finish does not start the next: the rest is Not checked, with the reason', () => {
  const s = storyOf(plan, [...leg('L1', 0, 'no')]);
  const l2 = s.line.find((x) => x.kind === 'leg' && x.id === 'L2');
  assert.equal(l2.state, 'Not checked');
  assert.match(l2.reason, /L1\) did not finish/);
  assert.equal(s.line.find((x) => x.kind === 'handover' && x.id === 'L2').answer, 'not_checked');
  assert.equal(s.state, 'Blocked');
});

test('lost in the handover is a result: it left, the receiver did their part and never met it', () => {
  const look = observed({ handover: plan.handovers[0], side: 'arrived', text: 'Welcome. Nothing shared with you yet', frame: frame('recv.png'), at: at(14), screen: '/app' });
  const s = storyOf(plan, [...leg('L1', 0), left('L2', 6), { kind: 'leg_started', leg: 'L2', at: at(10) }, look, { kind: 'leg_ended', leg: 'L2', at: at(15), finished: 'no', understood: 'not_checked', by: 'agent' }]);
  const h = s.line.find((x) => x.kind === 'handover' && x.id === 'L2');
  assert.deepEqual([h.answer, h.arrived, h.differed, h.failed], ['went_wrong', false, 'absent', 'arrived']);
  assert.ok(h.sent.frame && h.received.frame && h.sent.sawReference && !h.received.sawReference);
  assert.equal(s.state, 'Blocked');
  assert.equal(s.brokeAt.lostInHandover, true);
  assert.equal(s.brokeAt.failed, 'arrived');
  assert.equal(s.line.find((x) => x.kind === 'leg' && x.id === 'L2').lostInHandover, true);
  // the shape lane 1's projection takes
  assert.deepEqual(Object.keys(handoversOf(s)[0]), ['from', 'to', 'arrived', 'finished', 'understood', 'failed', 'sent', 'received', 'differed', 'seconds', 'answer', 'reason']);
});

test('it arrived, and then the receiver could not finish: the handover names which answer failed', () => {
  const s = storyOf(plan, [...leg('L1', 0), left('L2', 6), arrived('L2', 9), ...leg('L2', 10, 'no')]);
  const h = s.line.find((x) => x.kind === 'handover' && x.id === 'L2');
  assert.deepEqual([h.answer, h.arrived, h.finished, h.failed], ['arrived', true, false, 'finished']);
  assert.equal(s.brokeAt.kind, 'leg');
});

test('late is a way to go wrong', () => {
  const s = storyOf(plan, [...leg('L1', 0), left('L2', 6), arrived('L2', 6 + 75)]);
  const h = s.line.find((x) => x.kind === 'handover' && x.id === 'L2');
  assert.deepEqual([h.answer, h.differed, h.seconds, h.failed], ['went_wrong', 'late', 75, 'arrived']);
});

test('nothing there after the deadline on a loaded destination went wrong, and blocks the story there', () => {
  const miss = observed({ handover: plan.handovers[0], side: 'arrived', text: 'Nothing here yet', frame: frame('miss.png'), at: at(70), screen: '/inbox', by: 'mailbox' });
  const s = storyOf(plan, [...leg('L1', 0), left('L2', 6), miss]);
  const h = s.line.find((x) => x.kind === 'handover' && x.id === 'L2');
  assert.equal(h.answer, 'went_wrong');
  assert.match(h.reason, /60 s/);
  assert.equal(s.state, 'Blocked');
  // the same look before the deadline proves nothing yet
  const early = storyOf(plan, [...leg('L1', 0), left('L2', 6), { ...miss, at: at(20) }]);
  assert.equal(early.line.find((x) => x.kind === 'handover' && x.id === 'L2').answer, 'could_not_tell');
});

test('arrived, finished and understood stay three answers', () => {
  const s = storyOf(plan, [...leg('L1', 0), left('L2', 6), arrived('L2', 9), ...leg('L2', 10, 'no')]);
  assert.equal(s.answers.arrived, 'not_checked'); // the second handover was never tried: not checked is not failed
  assert.equal(s.line.find((x) => x.kind === 'handover' && x.id === 'L2').answer, 'arrived');
  assert.equal(s.answers.finished, 'no');
  assert.equal(s.answers.understood, 'not_checked');
  assert.equal(s.brokeAt.id, 'L2');
  assert.equal(s.brokeAt.kind, 'leg');
  assert.equal(s.state, 'Blocked');
});

test('a frame that is missing or empty proves nothing', () => {
  const noFrame = { ...arrived('L2', 9), frame: null };
  const s = storyOf(plan, [...leg('L1', 0), left('L2', 6), noFrame]);
  assert.equal(s.line.find((x) => x.kind === 'handover' && x.id === 'L2').answer, 'could_not_tell');
  assert.throws(() => observed({ handover: plan.handovers[0], side: 'left', text: REF, frame: path.join(dir, 'nope.png'), at: at(1) }), /frame/);
});

test('variants are compared apart, never added', () => {
  const direct = { ...plan, variant: { id: 'direct', say: 'One contact answers everything' }, legs: plan.legs.filter((l) => l.id !== 'L3'), handovers: [plan.handovers[0]] };
  const a = storyOf(plan, [...leg('L1', 0), left('L2', 6), arrived('L2', 9), ...leg('L2', 10), left('L3', 16), { kind: 'unproven', handover: 'L3', at: at(18), reason: 'no reader' }]);
  const b = storyOf(direct, [...leg('L1', 0), left('L2', 6), arrived('L2', 9), ...leg('L2', 10), ...leg('L9', 30)]);
  const rows = compareStories([a, b]);
  assert.deepEqual(rows.map((r) => [r.variant, r.state]), [['delegated', 'Could not tell'], ['direct', 'Done']]);
  assert.equal(rows[0].brokeAt, 'handover L3 (colleague)');
  assert.equal(rows[1].brokeAt, null);
  assert.ok(!('total' in rows));
});

test('lost in the handover while the receiver still finished is With difficulty, naming that handover (the server\'s rule)', () => {
  const miss = observed({ handover: plan.handovers[0], side: 'arrived', text: 'Nothing here yet', frame: frame('miss2.png'), at: at(70), screen: '/inbox', by: 'mailbox' });
  const s = storyOf(plan, [...leg('L1', 0), left('L2', 6), miss, ...leg('L2', 80), left('L3', 86), arrived('L3', 88), ...leg('L3', 90), ...leg('L9', 95)]);
  assert.equal(s.state, 'With difficulty');
  assert.deepEqual([s.brokeAt.kind, s.brokeAt.id, s.brokeAt.lostInHandover, s.brokeAt.failed], ['handover', 'L2', true, 'arrived']);
  assert.equal(s.line.find((x) => x.kind === 'leg' && x.id === 'L2').state, 'Done'); // the leg keeps its own state
  assert.deepEqual(s.answers, { arrived: 'no', finished: 'yes', understood: 'not_checked' });
});

test('a run\'s saved stories are read with every frame relative to the run, ready to be sent', () => {
  const run = fs.mkdtempSync(path.join(os.tmpdir(), 'run-'));
  fs.mkdirSync(path.join(run, 'direct', 'lead'), { recursive: true });
  fs.writeFileSync(path.join(run, 'direct', 'lead', '004.png'), 'png');
  const h = plan.handovers[0];
  const e = observed({ handover: h, side: 'left', text: REF, frame: path.join(run, 'direct', 'lead', '004.png'), at: at(6), root: path.join(run, 'direct') });
  fs.writeFileSync(path.join(run, 'direct', 'story.json'), JSON.stringify(storyOf(plan, [...leg('L1', 0, 'yes', { frames: ['lead/004.png'] }), e])));
  fs.mkdirSync(path.join(run, 'other'));
  fs.writeFileSync(path.join(run, 'other', 'story.json'), '{"schema":"something-else"}');
  const stories = storiesOfRun(run);
  assert.equal(stories.length, 1);
  assert.equal(stories[0].line.find((x) => x.kind === 'handover').sent.frame.file, 'direct/lead/004.png');
  assert.deepEqual(framesOfStories(stories), ['direct/lead/004.png']);
  assert.deepEqual(storiesOfRun(path.join(run, 'nope')), []);
});

test('each side names the record it showed and the fields it read, masked; what differed is said per field', () => {
  const h = plan.handovers[0];
  const sent = observed({ handover: h, side: 'left', text: REF, frame: frame('f-left.png'), at: at(6), record: `Request ${REF} · QA Hotel 3`, fields: { hotel: 'QA Hotel 3', contact: 'anna@test.revealwhy.com', rooms: '12', note: '' } });
  const got = observed({ handover: h, side: 'arrived', text: REF, frame: frame('f-in.png'), at: at(9), by: 'mailbox', record: 'Inbox · order 20261222001', fields: { hotel: 'QA Hotel 3', contact: 'boris@test.revealwhy.com', rooms: '14', extra: 'yes' } });
  const s = storyOf(plan, [...leg('L1', 0), sent, got]);
  const row = s.line.find((x) => x.kind === 'handover' && x.id === 'L2');
  assert.equal(row.sent.record, 'Request [reference] · QA Hotel 3');
  assert.equal(row.received.record, 'Inbox · order [number]');
  assert.deepEqual(row.fields, [
    { name: 'hotel', sent: 'QA Hotel 3', received: 'QA Hotel 3', same: true },
    // both read "[address]", and still they are known to differ: the exact values are compared by hash
    { name: 'contact', sent: '[address]', received: '[address]', same: false },
    { name: 'rooms', sent: '12', received: '14', same: false },
    { name: 'note', sent: null, received: null, same: null },
    { name: 'extra', sent: null, received: 'yes', same: null },
  ]);
  assert.deepEqual(handoversOf(s)[0].fields, row.fields);
  assert.ok(!/@|RW-ab12cd|20261222001/.test(JSON.stringify(s)));
  assert.equal(masked('see https://x.example/a/b?token=abc#frag now'), 'see https://x.example/a/b now');
  // a story without them is unchanged
  const plain = storyOf(plan, [...leg('L1', 0), left('L2', 6), arrived('L2', 9)]).line.find((x) => x.kind === 'handover' && x.id === 'L2');
  assert.ok(!('fields' in plain) && !('record' in plain.sent));
});
