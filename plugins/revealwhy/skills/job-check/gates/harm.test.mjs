import test from 'node:test';
import assert from 'node:assert/strict';
import { harmOf, harmSentence } from './harm.mjs';

test('each hard stop of the driver names its harm', () => {
  for (const [why, harm] of [
    ['a payment or a billing change: never', 'money'],
    ['a payment page (checkout.stripe.com): never opened', 'money'],
    ['card data: never typed', 'money'],
    ['a send to someone who is not a test address: not sent', 'person'],
    ['broadcasting in a customer account reaches real people: needs the real_sends switch too', 'person'],
    ['a send outside the product (a webhook, a callback, a chat channel or another host): never in act mode', 'person'],
    ['a delete of a record this run did not make: never', 'data'],
    ['shared_account: a record this run did not make stays untouched', 'data'],
    ['a transfer of ownership: never', 'data'],
    ['a password or sign-in code: never', 'secret'],
    ['an API key, token, credential or integration: never (the secret could leave the browser)', 'secret'],
    ['acting as another account: never', 'secret'],
    ['that text cannot be typed', 'secret'],
    ['the test account would leave the browser: never', 'secret'],
    ['"Upgrade to Team" may pay, order or change a plan: never pressed. Stop here and report what the screen shows.', 'money'],
    ['a delete address of a record this run did not make ("delete"): never opened', 'data'],
    ["a change of the account's sign-in or identity: never", 'secret'],
  ]) assert.equal(harmOf(why), harm, why);
});
test('a stop that prevents none of the four says so', () => {
  assert.equal(harmOf('look only: nothing is saved or sent'), 'none');
  assert.equal(harmOf("the run's create cap (100) is reached"), 'none');
  assert.equal(harmOf(''), 'none');
  assert.match(harmSentence('a delete of a record this run did not make: never'), /Why: it would destroy or change data this walk did not create\.$/);
});
