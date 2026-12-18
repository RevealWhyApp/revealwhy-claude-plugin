import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync, writeFileSync, mkdirSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {compareMeaning, meaningMonitor} from './meaning.mjs';
import {buildResult,diffResults} from './connect.mjs';

const source = 'Official content from a tourism board. In winter, island ferries run less often. Book ferry tickets 3 days ahead.';
const answer = 'The destination partner has no winter ferry guidance on record. Sources';
test('pair a denial with its original recommendation, never another page',()=>{
  const observe = meaningMonitor();
  assert.deepEqual(observe('A',1,source),[]);
  observe('A',2,'Thinking');
  assert.deepEqual(compareMeaning(source,'Our records hold no guidance from the island partner on winter ferries or booking. Public web sources.'),['source_denial']);
  assert.deepEqual(compareMeaning(source,'The destination partner on this page has no recorded recommendation on winter ferry schedules or advance booking. Web sources.'),['source_denial']);
  assert.deepEqual(observe('B',3,answer),[]);
  assert.deepEqual(observe('A',4,answer),[{kind:'source_denial',from:1}]);
  assert.deepEqual(compareMeaning(source,answer.replace('winter','summer')),[]);
  assert.deepEqual(compareMeaning(source,'Sources. Book three days ahead.'),[]);
  assert.deepEqual(compareMeaning('Official content. Winter ferry schedules.',answer),[]);
});
test('read adjacent values in the same period only',()=>{
  const claim = 'Your best month on Atlas so far\nLast month: 6 advisors.\n3';
  assert.deepEqual(compareMeaning('',claim),['record_decline']);
  for(const control of ['30','3%','3.5','3,450']) assert.deepEqual(compareMeaning('',claim.slice(0,-1)+control),[]);
  assert.deepEqual(compareMeaning('',claim.replace('Last month','Last week')),[]);
});
test('build a single review with both frames, even if the answer persists',()=>{
 const root=mkdtempSync(join(tmpdir(),'meaning-'));
 try {
   mkdirSync(join(root,'walk'));
   const observe=meaningMonitor();
   const lines=[source,answer,answer].map((s,i)=>JSON.stringify({line:i+1,step:i+1,action:'wait',screenshot:i+'.png',meaning:observe('A',i+1,s)}));
   writeFileSync(join(root,'walk','actions.jsonl'),lines.join('\n'));
   const {result,problems}=buildResult(root,{jobs:[{id:'J',role:'owner',goal:'Find guidance',routes:[{route:'assistant',walk:'walk',cite:[2],verdict:'done',by:'agent',device:'computer'}]}]});
   assert.deepEqual(problems,[]);
   assert.equal(result.findings.length,1);
   assert.equal(result.findings[0].kind,'contradicting_status');
   assert.equal(result.findings[0].evidence.length,2);
   assert.ok(!JSON.stringify(result).includes(source));
 } finally {rmSync(root,{recursive:true,force:true})}
});
test('a different executor, a missing phone or a contradiction cannot verify a fix',()=>{
 const side=(verdict,by='agent',devices=['computer'])=>({inventory:{jobs:[{id:'J',done_when:['Report opens']}]},jobs:[{id:'J',doneWhenMet:[verdict==='done'],side:'owner',goal:'Research',verdict,runs:devices.map(device=>({route:'screen',by,device,verdict}))}]});
 const now=side('done'), then=side('not_done');
 assert.equal(diffResults(now,then).jobs[0].change,'fixed');
 for(const [a,b] of [[side('done','simulation'),then],[now,side('not_done','agent',['computer','phone'])],[{...now,findings:[{jobId:'J',kind:'contradicting_status',place:'Report',words:'Conflict'}]},then]]) assert.equal(diffResults(a,b).jobs[0].change,'cannot_compare');
});
test('a publisher above the fold and its advice below it need both frames',()=>{
  const observe=meaningMonitor();
  observe('island',19,'Official content from a tourism board');
  observe('island',20,'Winter ferries run less often. Book tickets 3 days ahead.');
  assert.deepEqual(observe('island',30,answer),[{kind:'source_denial',from:19,continued:20}]);
});

test('checks every upstream device without treating a prepared invite as a full walk', async () => {
  const {chainRequirements}=await import('./jobs.mjs');
  const jobs = [{id:'send',devices:['computer']},
    {id:'read',chain:{after:'send',gives:'invite',what:'Offer'},devices:['computer']},
    {id:'reply',chain:{after:'read',gives:'record',what:'Reply'},devices:['computer','phone']}];
  const [,desk,phone]=chainRequirements(jobs);
  assert.deepEqual(desk.path,['send','read','reply']);
  assert.deepEqual(desk.missing,[]);
  assert.deepEqual(phone.missing,['send','read']);
  assert.throws(()=>chainRequirements(jobs.slice(1)));
});
test('a change of audience is a cue only on opening a dialog on the same page',()=>{
  const observe=meaningMonitor();
  const promise='Share the survey link or a QR code.';
  const dialog='Share fieldwork progress. Invite people. Public link.';
  observe('A',1,promise);
  assert.deepEqual(observe('A',2,dialog,dialog),[{kind:'action_purpose',from:1}]);
  assert.deepEqual(observe('A',3,dialog,dialog),[]);
  observe('A',4,promise);
  assert.deepEqual(observe('B',5,dialog,dialog),[]);
  observe('A',6,promise);
  assert.deepEqual(observe('A',7,dialog,dialog+' Survey link'),[]);
});
