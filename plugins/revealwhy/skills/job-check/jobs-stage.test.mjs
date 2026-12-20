import test from 'node:test';
import assert from 'node:assert/strict';
import { checkList } from './jobs.mjs';

test('pull then push preserves account stages and task constraints',()=>{
  const base={schema:'job-list/1',roles:[{id:'owner',who:'Owner'}]};
  const job={id:'R19',role:'owner',goal:'Open a saved task',done_when:['Task appears'],constraints:['Inspect only.']};
  for(const account_stage of ['signed_out','new','returning','at_limit','invited','shared','revoked']){
    const result=checkList({...base,jobs:[{...job,account_stage}]});
    assert.equal(result.list.jobs[0].account_stage,account_stage);
    assert.deepEqual(result.list.jobs[0].constraints,job.constraints);
  }
  assert.ok(checkList({...base,jobs:[{...job,account_stage:'invalid'}]}).problems.some(x=>x.code==='invalid_account_stage'));
});
