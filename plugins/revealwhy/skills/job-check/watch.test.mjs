import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import {watch,decide} from './watch.mjs';

const plan={schema:'job-check-watch/1',role:'Editor',mode:'look',start:'https://demo.test',product:'demo',finding:'fp_1',job:'J1',device:'computer',route:'screen',
  steps:[{a:{action:'click',name:'Open report'}}],words:['Visible report']};
const issue={job_id:'J1',key:'fp_1',status:'open',attempt:{device:'computer',route:'screen'},can_mark_fixed:true,
  ticket:{target:'github',status:'done',closed_at:'2026-12-14T11:00:00Z'}};
const data={jobs:[{id:'J1',kind:'Editor'}],site:plan.start,findings:[issue]};
test('rejects mismatched sites, roles, devices, action mode and incomplete closure',()=>{
  for(const delta of [{role:'Admin'},{route:'assistant'},{device:'phone'},{mode:'act'},{product:'other'},{start:'https://else.test'}])
    assert.equal(decide(data,{...plan,...delta},'demo','fp_1'),'mismatch');
  for(const status of ['open','closed','in_progress','unknown'])
    assert.equal(decide({...data,findings:[{...issue,ticket:{...issue.ticket,status}}]},plan,'demo','fp_1'),'waiting');
  assert.equal(decide({...data,findings:[{...issue,ticket:{target:'notion',status:'done'}}]},plan,'demo','fp_1'),'missing-close-time');
});
test('replays once per closure, including a reopen and second completion',async()=>{
  const spec=path.join(fs.mkdtempSync(path.join(os.tmpdir(),'rw-watch-')),'plan.json');
  fs.writeFileSync(spec,JSON.stringify(plan));
  const results=[];
  let calls=0;
  const input={product:'demo',finding:'fp_1',spec,once:true,get:async()=>structuredClone(data),out:r=>results.push(r.state),run:async()=>{calls++;return 'criteria-observed'}};
  await watch(input);await watch(input);
  await watch({...input,get:async()=>({...data,findings:[{...issue,ticket:{...issue.ticket,closed_at:'2026-12-15T11:00:00Z'}}]})});
  assert.equal(calls,2);
  assert.deepEqual(results,['criteria-observed','already-started','criteria-observed']);
});
test('real read-only driver observes a local outcome for a simulated Notion completion',{skip:!process.env.JC_CHROMIUM},async t=>{
  let extra = "";
  const web=http.createServer((q,r)=>{r.setHeader('content-type','text/html');r.end('<button onclick="this.textContent=\'Visible report\'">Open report</button>'+extra);});
  await new Promise(resolve=>web.listen(0,'127.0.0.1',resolve));
  t.after(()=>web.close());
  const site='http://127.0.0.1:'+web.address().port;
  const walk=fs.mkdtempSync(path.join(os.tmpdir(),'rw-watch-'));
  fs.writeFileSync(path.join(walk,'run.json'),JSON.stringify({JC_MODE:'look',JC_START:site}));
  fs.writeFileSync(path.join(walk,'actions.jsonl'),JSON.stringify({line:1,result:'done',...plan.steps[0].a}));
  const {watchFile:spec}=JSON.parse(execFileSync(process.execPath,[
    fileURLToPath(new URL('./replay.mjs',import.meta.url)), '--freeze',walk,'--line','1','--job','J1',
    '--route','menus','--product','demo','--role','Editor','--finding','fp_1','--done-when','Visible report','--to',walk
  ],{encoding:'utf8'}));
  const reports=[];
  await watch({product:'demo',finding:'fp_1',spec,once:true,get:async()=>({...data,site,findings:[{...issue,ticket:{...issue.ticket,target:'notion'}}]}),out:r=>reports.push(r)});
  assert.equal(reports[0].state,'criteria-observed');
  extra='<p>Your best month so far</p><p>Last month: 6 visits.</p><p>3</p>';
  await watch({product:'demo',finding:'fp_1',spec,once:true,get:async()=>({...data,site,findings:[{...issue,ticket:{...issue.ticket,target:'notion',closed_at:'2026-12-16T11:00:00Z'}}]}),out:r=>reports.push(r)});
  assert.equal(reports[1].state,'conflicting-evidence');
});

test('a scripted replay cannot verify a simulation',()=>{
  const attempt={...issue.attempt,by:'simulation'};
  assert.equal(decide({...data,findings:[{...issue,attempt}]},plan,'demo','fp_1'),'mismatch');
});
