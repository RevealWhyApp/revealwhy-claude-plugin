import test from 'node:test';
import assert from 'node:assert/strict';
import { asVisitorResult } from './visitor-stop.mjs';

const walked = Array.from({ length: 40 }, (_, i) => ({ line: i + 1, action: 'click', result: 'done' }));

test('a used-up action budget is our limit, not the visitor: it stays skipped (budget)', () => {
  assert.equal(asVisitorResult({ route: 'menus', walk: 'w1', verdict: 'skipped (budget)' }, walked).verdict, 'skipped (budget)');
});
test('lost patience reported by the visitor is not done, with the reason', () => {
  const r = asVisitorResult({ route: 'menus', walk: 'w1', verdict: 'could_not_tell', gaveUp: 'lost_patience' }, walked);
  assert.equal(r.verdict, 'not done');
  assert.deepEqual(r.cite, [40]);
  assert.match(r.why, /lost patience/);
});
test('could not find and did not wait are results with their reason', () => {
  const found = asVisitorResult({ route: 'menus', walk: 'w1', verdict: 'could_not_tell', gaveUp: 'could_not_find', why: 'No Share control on the report.', cite: [7] }, walked);
  assert.equal(found.verdict, 'not done');
  assert.match(found.why, /^The visitor could not find the way\. No Share control/);
  const waited = asVisitorResult({ route: 'menus', walk: 'w1', verdict: 'not done', gaveUp: 'did_not_wait', cite: [9] }, walked);
  assert.equal(waited.verdict, 'not done');
  assert.match(waited.why, /did not wait for the product to answer/);
});
test('a stop of ours is never turned into a product result', () => {
  const guarded = [...walked.slice(0, 5), { line: 6, action: 'click', result: 'stopped by our guard', why: 'a payment: never' }];
  assert.equal(asVisitorResult({ route: 'menus', walk: 'w1', verdict: 'could_not_tell', gaveUp: 'could_not_find' }, guarded).verdict, 'could_not_tell');
  assert.equal(asVisitorResult({ route: 'menus', walk: 'w1', verdict: 'skipped (budget)' }, guarded).verdict, 'skipped (budget)');
  // a route that was never walked is not a visitor's stop
  assert.equal(asVisitorResult({ route: 'help', verdict: 'skipped (budget)' }, []).verdict, 'skipped (budget)');
  // a done run is left alone whatever it says
  assert.equal(asVisitorResult({ route: 'menus', walk: 'w1', verdict: 'done', gaveUp: 'lost_patience' }, walked).verdict, 'done');
});
