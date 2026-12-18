// The server supplies ticket state only. Actions come from a locally approved frozen plan,
// never from a tracker, downloaded spec or a shell command.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {spawn} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {createInterface} from 'node:readline';
import {setTimeout as wait} from 'node:timers/promises';

export function decide(data, plan, product, finding) {
  const job = data.jobs.find(j=>j.id===plan.job);
  const issue = data.findings.find(f=>f.key===finding && f.job_id===plan.job);
  if (!job || !issue || issue.checked===false || job.checked===false || plan.product!==product ||
      plan.finding!==finding || plan.mode!=='look' || !plan.role || plan.role!==job.kind ||
      new URL(data.site).origin!==new URL(plan.start).origin ||
      !['computer','phone','tablet'].includes(plan.device) || issue.attempt?.device!==plan.device ||
      issue.attempt?.by==='simulation' || issue.attempt?.route!==plan.route || plan.route!=='screen') return 'mismatch';
  if(issue.status!=='open') return 'already-marked';
  if(!issue.ticket) return 'no-ticket';
  if(issue.ticket.status!=='done') return 'waiting';
  return issue.ticket.closed_at && issue.can_mark_fixed ? 'replay' : 'missing-close-time';
}

async function replay(plan, folder) {
  const env = {...process.env};
  for(const key of Object.keys(env)) if(key.startsWith('JC_') && !['JC_CHROMIUM','JC_SECRET_FILE','JC_ACCOUNT','JC_ACCOUNT_DIR'].includes(key)) delete env[key];
  const child=spawn(process.execPath,[fileURLToPath(new URL('./driver.mjs',import.meta.url))],{
    env:{...env,JC_OUT:folder,JC_START:plan.start,JC_MODE:'look',JC_NO_SEND:'1',JC_DEVICE:plan.device==='computer'?'desktop':plan.device,
      ...(plan.viewport ? {JC_VIEWPORT:plan.viewport}:{}),JC_MAX_STEPS:String(plan.steps.length+plan.words.length+5)},
    stdio:['ignore','pipe','inherit'],
  });
  const reader=createInterface({input:child.stdout});
  let act;
  try {
    const ready=await new Promise((resolve,reject)=>{
      const timer=setTimeout(()=>reject(new Error('Driver timeout')),60000);
      child.once('error',reject);
      child.once('exit',()=>{clearTimeout(timer);reject(new Error('Driver stopped'));});
      reader.once('line',line=>{clearTimeout(timer);try{resolve(JSON.parse(line));}catch{reject(new Error('Invalid driver response'));}});
    });
    if(!ready.ready) throw new Error('Driver unavailable');
    let conflict=Boolean(ready.first?.meaning?.length);
    act=async action=>{
      const response=await fetch('http://127.0.0.1:'+ready.port+'/do',{method:'POST',headers:{'x-jc':ready.token},body:JSON.stringify(action),signal:AbortSignal.timeout(60000)});
      const value=await response.json();
      if(!response.ok || value.refused || value.error || value.stoppedByGuard || value.notDone) throw new Error('Stopped before completion');
      if(value.meaning?.length) conflict=true;
      return value;
    };
    let last=ready.first;
    for(const {a} of plan.steps) last=await act(a);
    const seen=()=>[last.text??'',...(last.messagesSeen??[])].join(' ');
    for(const word of plan.words) if(!seen().includes(word)) last=await act({action:'wait',seconds:10,until:word});
    if(conflict) return 'conflicting-evidence';
    return plan.words.every(w=>seen().includes(w))?'criteria-observed':'criteria-unconfirmed';
  } finally {
    if(act) await act({action:'stop'}).catch(()=>{});
    reader.close();
    child.kill();
  }
}

export async function watch({product, finding, spec, get, once, out, run=replay}) {
  const source=fs.readFileSync(spec,'utf8');
  const plan=JSON.parse(source);
  if(plan.schema!=='job-check-watch/1' || !plan.words?.length || !plan.words.every(w=>typeof w==='string' && w.trim()) ||
    !Array.isArray(plan.steps) || plan.steps.some(({a})=>!['click','scroll','wait','look','key','signin','select','back','type','press'].includes(a?.action))) throw new Error('Use an approved read-only replay plan');
  do {
    const data=await get();
    const state=decide(data,plan,product,finding);
    if(state==='replay'){
      const ticket=data.findings.find(f=>f.key===finding && f.job_id===plan.job).ticket;
      const id=crypto.createHash('sha256').update(JSON.stringify([product,finding,plan.job,plan.route,plan.device,plan.role,ticket.target,ticket.closed_at])).digest('hex');
      const base=path.join(path.dirname(spec),'watch-results');
      fs.mkdirSync(base,{recursive:true,mode:0o700});
      const folder=path.join(base,id);
      try {fs.mkdirSync(folder,{mode:0o700});} catch(e) {
        if(e.code!=='EEXIST') throw e;
        out({state:'already-started',folder}); return;
      }
      let result;
      try { result=await run(plan,folder); } catch { result='incomplete'; }
      const record={state:result,job:plan.job,product,finding,closed:ticket.closed_at,checked:new Date().toISOString(),method:'scripted replay',folder};
      fs.writeFileSync(path.join(folder,'retest.json'),JSON.stringify(record),{mode:0o600});
      out(record);
      return;
    }
    out({state});
    if(state!=='waiting' || once) return;
    await wait(60000);
  }while(true);
}
