import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isolated } from './isolated.mjs';

test('rejects unexpected mounts before launch',async()=>{
  for (const target of ['/host','/app/../host','/app:rw']) {
    await assert.rejects(isolated({image:'composer:2',command:['true'],mounts:[['/tmp',target]]},()=>{}),/mount/);
  }
});
test('private attempt, one response per slot, no inherited network or record', {skip:process.env.RW_ISOLATION_TEST!=='1'},async()=>{
  const results=await Promise.all([0,1].map(n=>isolated({image:'composer:2',timeout:15,command:['sh','-ec',`
    test ! -e /bridge/value
    test ! -e /sys/class/net/eth0
    printf '"%s"' "$RW_ATTEMPT" >/bridge/start
    until test -f /bridge/value; do sleep .1; done
    cat /bridge/value > /bridge/result
  `]},async ({attempt,send,receive})=>{
    assert.equal(await receive('start'),attempt);
    assert.throws(()=>send('../outside',1));
    send('value',n);
    assert.throws(()=>send('value',n+1),{code:'EEXIST'});
    assert.equal(await receive('result'),n);
    return attempt;
  })));
  assert.notEqual(...results);
});
