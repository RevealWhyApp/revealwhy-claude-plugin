import { test } from 'node:test';
import assert from 'node:assert/strict';
import { identityReturn } from './identity-return.mjs';

const site = 'https://staging.example.org';
const issuer = 'https://tenant.example.org';
const auth = issuer+'/authorize?state=state-123456&response_type=code&client_id=fixture&redirect_uri='+encodeURIComponent(site);
const back = site+'/?code=one-time-code&state=state-123456';
function flow() { return identityReturn(site, new Set([issuer])); }

test('a provider return must bind the code, state, origin and path exactly', () => {
  for (const url of [back+'x',back+'&state=state-123456',back+'&invite=12345678',back+'#extra',
      back.replace('/?', '/delete?'),back.replace('staging.', ''),back.replace('https://','https://user@')]) {
    const f=flow();
    f.observe(auth);
    assert.equal(f.redirect(issuer+'/resume',url),false);
    assert.equal(f.matches(new URL(url)),false);
  }
  for(const start of [auth+'&state=other', auth.replace('state=', 'nonce='), auth.replace('tenant.', 'other.'),auth.replace('staging.', '')]) {
    const f=flow();
    f.observe(start);
    assert.equal(f.redirect(issuer,back),false);
  }
});
test('only the current approved provider can bind a single return and it can be cleared', () => {
  const f=flow();
  assert.equal(f.redirect(issuer,back),false);
  f.observe(auth);
  assert.equal(f.redirect(site,back),false);
  assert.equal(f.redirect(issuer,back),true);
  assert.equal(f.matches(new URL(back)),true);
  assert.equal(f.redirect(issuer,back+'x'),false);
  assert.equal(f.matches(new URL(back+'x')),false);
  f.clear();
  assert.equal(f.matches(new URL(back)),false);
});
