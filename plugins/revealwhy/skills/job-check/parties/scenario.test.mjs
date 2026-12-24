import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkScenario, prepareScenario, variantsOf, addressOf, variantCode, READY_SCHEMA } from './scenario.mjs';
import { checkList } from '../jobs.mjs';

const scenario = (over = {}) => ({
  schema: 'scenario/1', id: 'onboarding', name: 'Hotel onboarding', site: 'http://127.0.0.1:8085', sign_up: true,
  mailbox_page: '/inbox?to={address}',
  roles: [
    { id: 'operator', who: 'Runs the marketplace' },
    { id: 'hotel_contact', who: 'The person the hotel named' },
    { id: 'hotel_colleague', who: 'A colleague of the contact' },
  ],
  legs: [
    { id: 'HD1', role: 'operator', goal: 'Ask the hotel for its missing details', done_when: ['Request sent'] },
    { id: 'HD2', role: 'hotel_contact', goal: 'Answer the request and pass one section to a colleague', done_when: ['Section passed on'], after: 'HD1', receives: { gives: 'invite', what: 'the request for details' } },
    { id: 'HD3', role: 'hotel_colleague', goal: 'Fill in the section I was given', done_when: ['Section saved'], after: 'HD2', receives: { gives: 'invite', what: 'the delegated section' } },
    { id: 'HD4', role: 'operator', goal: 'See the complete reply from the hotel', done_when: ['All sections answered'], after: 'HD3', receives: { gives: 'record', what: 'the completed request' } },
  ],
  variants: [
    { id: 'delegated', say: 'The contact passes one section to a colleague' },
    { id: 'direct', say: 'One contact answers everything', without: ['HD3'] },
  ],
  ...over,
});
const facts = (over = {}) => ({ product: null, stored: new Set(), envSet: new Set(), approved: false, run: { dir: '/tmp/run-1', code: 'abcdefgh2345' }, here: '/plugin', ...over });

test('one description: three roles get an identity and a run mailbox each, and the answer is one question that lists what will be made', () => {
  const r = prepareScenario(scenario(), facts());
  assert.equal(r.schema, READY_SCHEMA);
  assert.equal(r.state, 'needs_answer');
  assert.equal(r.question.id, 'act');
  assert.match(r.question.ask, /127\.0\.0\.1:8085/);
  assert.deepEqual(r.missing, []);
  assert.deepEqual(r.roles.map((x) => [x.id, x.identity.kind]), [['operator', 'run'], ['hotel_contact', 'run'], ['hotel_colleague', 'run']]);
  // each condition has its own people, so one never meets what another left behind
  const code = variantCode('abcdefgh2345', 'delegated');
  assert.match(code, /^[a-z2-7]{12}$/);
  assert.notEqual(code, variantCode('abcdefgh2345', 'direct'));
  assert.deepEqual(r.variants[0].roles, [
    { id: 'operator', mailbox: addressOf('operator', 1, code) },
    { id: 'hotel_contact', mailbox: `hotelcontact-1-${code}@test.revealwhy.com` },
    { id: 'hotel_colleague', mailbox: `hotelcolleag-1-${code}@test.revealwhy.com` },
  ]);
  assert.deepEqual(r.variants[1].roles.map((x) => x.id), ['operator', 'hotel_contact']);
  assert.equal(r.creates.filter((c) => c.kind === 'account').length, 5);
  assert.ok(r.creates.filter((c) => c.kind === 'account').every((c) => /run mailbox/.test(c.what)));
  assert.deepEqual(r.counts, { questions: 1, manual: 0 });
});

test('after the one yes it is ready: contracts, the job list and every driver setting are derived, none written by hand', () => {
  const r = prepareScenario(scenario(), facts({ approved: true }));
  assert.equal(r.state, 'ready');
  assert.equal(r.question, null);
  assert.deepEqual(r.counts, { questions: 0, manual: 0 });
  const v = r.variants.find((x) => x.id === 'delegated');
  assert.deepEqual(v.legs.map((l) => [l.id, l.mode, l.state]), [['HD1', 'act', 'ready'], ['HD2', 'act', 'after'], ['HD3', 'act', 'after'], ['HD4', 'act', 'after']]);
  assert.deepEqual(v.handovers.map((h) => [h.id, h.fromRole, h.toRole, h.channel, h.withinSeconds, h.planned]), [
    ['HD2', 'operator', 'hotel_contact', 'mailbox_page', 300, 'provable'],
    ['HD3', 'hotel_contact', 'hotel_colleague', 'mailbox_page', 300, 'provable'],
    ['HD4', 'hotel_colleague', 'operator', 'screen', 30, 'provable'],
  ]);
  assert.ok(v.handovers.every((h) => /^RW-[a-z2-7]{6}$/.test(h.reference)));
  assert.equal(new Set(v.handovers.map((h) => h.reference)).size, 3);
  // one browser per role, each with its own port and folder, signing up through the driver
  const d = v.drivers;
  assert.deepEqual(Object.keys(d), ['operator', 'hotel_contact', 'hotel_colleague']);
  assert.equal(new Set(Object.values(d).map((x) => x.env.JC_PORT)).size, 3);
  for (const x of Object.values(d)) {
    assert.equal(x.env.JC_SIGNUP, '1');
    assert.equal(x.env.JC_MODE, 'act');
    assert.equal(x.env.JC_ACT_ORIGINS, 'http://127.0.0.1:8085');
    assert.equal(x.env.JC_RUN_DIR, '/tmp/run-1/delegated');
    assert.match(x.start, /^env -i .*node '\/plugin\/driver\.mjs'$/);
  }
  // the briefs carry the address to send to and the reference, never the done-when words
  assert.ok(v.legs[0].brief.send.includes(v.roles[1].mailbox));
  assert.ok(v.legs[0].brief.send.includes(v.handovers[0].reference));
  assert.ok(!JSON.stringify(v.legs.map((l) => l.brief)).includes('Request sent'));
  // the list is the stored shape, with the chain
  const checked = checkList(r.list);
  assert.equal(checked.problems, undefined);
  assert.deepEqual(checked.list.jobs.find((j) => j.id === 'HD2').chain, { after: 'HD1', gives: 'invite', what: 'the request for details' });
});

test('conditions are variants of one scenario: the direct one drops the colleague and joins the chain around it', () => {
  const vs = variantsOf(scenario());
  assert.deepEqual(vs.map((v) => [v.id, v.legs.map((l) => `${l.id}<${l.after ?? ''}`)]), [
    ['delegated', ['HD1<', 'HD2<HD1', 'HD3<HD2', 'HD4<HD3']],
    ['direct', ['HD1<', 'HD2<HD1', 'HD4<HD2']],
  ]);
  const r = prepareScenario(scenario(), facts({ approved: true }));
  const direct = r.variants.find((x) => x.id === 'direct');
  assert.deepEqual(direct.handovers.map((h) => [h.id, h.fromRole, h.toRole]), [['HD2', 'operator', 'hotel_contact'], ['HD4', 'hotel_contact', 'operator']]);
  assert.deepEqual(Object.keys(direct.drivers), ['operator', 'hotel_contact']);
  assert.notEqual(direct.handovers[0].reference, r.variants[0].handovers[0].reference);
  assert.notEqual(direct.drivers.operator.env.JC_OUT, r.variants[0].drivers.operator.env.JC_OUT);
});

test('stored accounts are reused and nothing is asked when the owner already allowed acting', () => {
  const product = { version: 1, site: 'http://127.0.0.1:8085', mode: 'act', act_origins: ['http://127.0.0.1:8085'], roles: { operator: { account: 'operator' }, hotel_contact: { account_env: ['HC_USER', 'HC_PASS'] } } };
  const r = prepareScenario(scenario({ sign_up: false, roles: scenario().roles.slice(0, 2), legs: scenario().legs.slice(0, 2), variants: undefined }), facts({ product, stored: new Set(['operator']), envSet: new Set(['HC_USER', 'HC_PASS']), approved: true }));
  assert.equal(r.state, 'ready');
  assert.deepEqual(r.roles.map((x) => x.identity.kind), ['stored', 'env']);
  assert.deepEqual(r.creates.filter((c) => c.kind === 'account'), []);
  const d = r.variants[0].drivers;
  assert.equal(d.operator.env.JC_ACCOUNT, 'operator');
  assert.equal(d.operator.env.JC_SIGNUP, undefined);
  assert.equal(d.hotel_contact.env.JC_ACCOUNT_ENV, 'HC_USER:HC_PASS');
  assert.match(d.hotel_contact.start, /HC_USER="\$HC_USER"/);
  // a stored account's own mailbox is not ours to read: the handover is planned as Could not tell, with the reason
  const h = r.variants[0].handovers[0];
  assert.equal(h.planned, 'could_not_tell');
  assert.match(h.reason, /mailbox/);
});

test('a refusal names the one missing thing and the one action; the legs that do not need it are still ready', () => {
  const s = scenario({ sign_up: false });
  const product = { version: 1, site: s.site, mode: 'act', act_origins: [s.site], roles: { operator: { account: 'operator' } } };
  const r = prepareScenario(s, facts({ product, stored: new Set(['operator']), approved: true }));
  assert.equal(r.state, 'ready');
  assert.equal(r.missing.length, 2);
  assert.deepEqual(r.missing.map((m) => [m.what, m.affects]), [
    ['a test account for hotel_contact', ['HD2', 'HD3', 'HD4']],
    ['a test account for hotel_colleague', ['HD3', 'HD4']],
  ]);
  assert.match(r.missing[0].action, /--store-account hotel_contact/);
  assert.equal(r.counts.manual, 2);
  const legs = r.variants[0].legs;
  assert.deepEqual(legs.map((l) => l.state), ['ready', 'refused', 'refused', 'refused']);
  assert.equal(legs[1].missing, 'a test account for hotel_contact');
  // nothing at all can run: the answer is the first missing thing
  const none = prepareScenario(scenario({ sign_up: false }), facts({ approved: true }));
  assert.equal(none.state, 'refused');
  assert.equal(none.say, `Missing: a test account for operator. ${none.missing[0].action}`);
});

test('a goal that names no change is looked at, not blocked; a paying leg only looks; neither needs the yes', () => {
  const s = scenario({
    roles: [{ id: 'advisor', who: 'Travel advisor' }],
    legs: [
      { id: 'A1', role: 'advisor', goal: 'Make our offers look like us', done_when: ['Brand'] },
      { id: 'A2', role: 'advisor', goal: 'Pay for the Team plan', done_when: ['Receipt'] },
    ],
    variants: undefined,
  });
  const r = prepareScenario(s, facts({ limits: { A2: [{ rule: 'pay' }] }, product: { version: 1, site: s.site, roles: { advisor: { account: 'advisor' } } }, stored: new Set(['advisor']) }));
  assert.deepEqual(r.variants[0].legs.map((l) => [l.id, l.mode, l.state]), [['A1', 'look', 'ready'], ['A2', 'look', 'ready']]);
  assert.match(r.variants[0].legs[1].limit, /never pays/);
  assert.equal(r.question, null);
  assert.equal(r.state, 'ready');
  assert.equal(r.variants[0].drivers.advisor.env.JC_MODE, 'look');
});

test('a mailbox nobody here can read is planned as Could not tell, never as ready and never as failed', () => {
  const r = prepareScenario(scenario({ mailbox_page: undefined }), facts({ approved: true }));
  const h = r.variants[0].handovers[0];
  assert.equal(h.channel, 'mailbox');
  assert.equal(h.planned, 'could_not_tell');
  assert.match(h.reason, /no reader/);
  assert.equal(r.missing.find((m) => m.kind === 'unproven').what, 'a reader for the run mailboxes');
  assert.equal(r.variants[0].legs[0].state, 'ready');
});

test('two roles whose names shorten to the same word still get two addresses', () => {
  const s = scenario({ roles: [{ id: 'hotel_manager_east', who: 'a' }, { id: 'hotel_manager_west', who: 'b' }], legs: [{ id: 'A', role: 'hotel_manager_east', goal: 'Send an offer', done_when: ['x'] }, { id: 'B', role: 'hotel_manager_west', goal: 'Open the offer', done_when: ['y'], after: 'A', receives: { gives: 'invite', what: 'offer' } }], variants: undefined });
  const r = prepareScenario(s, facts({ approved: true }));
  assert.equal(new Set(r.variants[0].roles.map((x) => x.mailbox)).size, 2);
  assert.ok(r.variants[0].roles.every((x) => /^[a-z0-9]{1,12}-1-[a-z2-7]{12}@test\.revealwhy\.com$/.test(x.mailbox)));
});

test('a scenario that does not read is refused with the place of each problem', () => {
  const bad = checkScenario({ schema: 'scenario/1', id: 'x', name: 'x', site: 'ftp://x', roles: [{ id: 'Op', who: 'x' }], legs: [{ id: 'L1', role: 'ghost', goal: 'g', done_when: [] }, { id: 'L2', role: 'Op', goal: 'g', done_when: ['a'], after: 'L9' }] });
  assert.deepEqual(bad.problems.map((p) => p.path), ['site', 'roles[0].id', 'legs[0].role', 'legs[0].done_when', 'legs[1].role', 'legs[1].after']);
});
