import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { checkedDraft, resumeRoute } from './product-memory.mjs';
const fixture = JSON.parse(
  readFileSync(new URL('../../../../tests/integration/fixtures/memory-14.json', import.meta.url)),
)[0];
const snapshot = { productId: 'example', site: 'https://test.invalid', version: 2, entries: fixture.entries };
const scope = { ...snapshot, ...fixture.entries.find((e) => e.rules) };
test('a different worker can check fresh identities with the frozen mappings', () => {
  const memory = resumeRoute(snapshot, scope);
  const sent = { id: 784, offer_id: 913 },
    received = { agent_offer_id: 784, id: 913 };
  assert.equal(memory.compare(sent, received).state, 'consistent');
  assert.equal(memory.compare(sent, { ...received, id: 914 }).state, 'conflict');
  assert.equal(memory.compare(sent, { id: 913 }).state, 'unknown');
  assert.deepEqual(memory.bind().departure(sent), memory.bind().arrival(received));
  for (const mismatch of [
    { productId: 'elsewhere' },
    { version: 1 },
    { route: 'control' },
    { environment: 'site' },
    { source: 'simulation' },
    { devices: ['phone'] },
    { site: 'https://other.invalid' },
  ])
    assert.throws(() => resumeRoute(snapshot, { ...scope, ...mismatch }));
});
test('draft serialization cannot include raw recordings, arbitrary instructions or secrets', () => {
  const draft = checkedDraft(
    {
      ...snapshot,
      base_version: 1,
      entries: [
        {
          ...scope,
          password: 'sensitive',
          text: 'sensitive',
          rules: scope.rules.map((r) => ({ ...r, raw: 'sensitive' })),
        },
      ],
    },
    snapshot.productId,
  );
  assert.doesNotMatch(JSON.stringify(draft), /sensitive/);
  assert.throws(() => checkedDraft({ ...draft, entries: [{ ...scope, reason: 'fixed' }] }, snapshot.productId));
});
