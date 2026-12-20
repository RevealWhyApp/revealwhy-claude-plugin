import { createHash, randomUUID } from "node:crypto";
import { mkdirSync, readdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const digest=(parts:unknown[])=>createHash("sha256").update(JSON.stringify(parts)).digest("hex");
const day=86400000;
export type EventKind="start"|"stop"|"approval"|"blocked"|"policy";
const kinds:EventKind[]=["start","stop","approval","blocked","policy"];
// Local diagnostics only. A given consent request counts once, even when polled.
// No screen data, action arguments, URLs, credentials or raw session IDs on disk.
export function activity(root:string, scope:string[], id:string, now=Date.now()){
 const dir=join(root,"journey-activity",digest(scope));
 const journey=digest([...scope,id]);
 function record(kind:EventKind,token:string,reason=""){
   try{
     mkdirSync(dir,{recursive:true,mode:0o700});
     const file=join(dir,journey+"-"+digest([kind,token])+".json");
     const tmp=join(dir,randomUUID()+".tmp");
     const safe=["read_only","staging_access","account_missing","browser_unavailable","delivery_unavailable",
       "pending_handover","environment_paused","inbox_missing","live_read_only","inspect_only","no_access_requests"].includes(reason)?reason:"other";
     writeFileSync(tmp,JSON.stringify({kind,at:now,reason:safe}),{flag:"wx",mode:0o600});
     renameSync(tmp,file);
     return true;
   }catch{return false}
 }
 function report(){
   const totals={start:0,stop:0,approval:0,blocked:0,policy:0};
   const reasons:Record<string,number>={};
   try{
     mkdirSync(dir,{recursive:true,mode:0o700});
     for(const file of readdirSync(dir)){
       if(!/^[a-f0-9]{64}-[a-f0-9]{64}\.json$/.test(file))continue;
       const path=join(dir,file);
       const e=JSON.parse(readFileSync(path,"utf8"));
       if(!Number.isFinite(e.at)||!kinds.includes(e.kind))continue;
       if(now-e.at>=30*day){unlinkSync(path);continue}
       if(!file.startsWith(journey+"-"))continue;
       const kind:EventKind=e.kind;
       totals[kind]++;
       if(kind!=="start"&&kind!=="stop"&&/^[a-z_]{1,40}$/.test(e.reason))reasons[e.reason]=(reasons[e.reason]??0)+1;
     }
   }catch{return {available:false}}
   return {available:true,observed:Object.values(totals).some(n=>n>0),windowDays:30,browserStarts:totals.start,browserStops:totals.stop,
     accessRequests:totals.approval,blockedStarts:totals.blocked,policyStops:totals.policy,reasons,
     scope:"This local connection and journey. Counts MCP approval requests, not questions asked separately by the assistant. Browser stops are not verdicts."};
 }
 // One atomic, local activity draft per attempt. No page text or user input.
 const actions=["start","stop","click","type","recipient","signin","scroll","look","wait","back","reopen"];
 const outcomes=["observed","uncertain","refused","inspection","closed"];
 type Step={action:string;outcome:string;at:number};
 type Draft={version:number;device:string;steps:Step[]};
 function readDraft(path:string):Draft|undefined{
   try {
     const d=JSON.parse(readFileSync(path,"utf8"));
     if(!Number.isSafeInteger(d.version)||!["computer","phone","tablet"].includes(d.device)||
       !Array.isArray(d.steps)||!d.steps.length||d.steps.length>128)return;
     const steps:Step[]=[];
     for(const s of d.steps){
       if(!actions.includes(s.action)||!outcomes.includes(s.outcome)||!Number.isSafeInteger(s.at)||s.at>now)return;
       steps.push({action:s.action,outcome:s.outcome,at:s.at});
     }
     return {version:d.version,device:d.device,steps};
   }catch{return}
 }
 function step(token:string,version:number,device:string,action:string,outcome:string){
   if(!actions.includes(action)||!outcomes.includes(outcome))return false;
   try{
     mkdirSync(dir,{recursive:true,mode:0o700});
     const file=join(dir,journey+"-"+digest(["walk",token])+".draft");
     const d=readDraft(file)??{version,device,steps:[]};
     if(d.version!==version||d.device!==device)return false;
     d.steps.push({action,outcome,at:now});
     d.steps=d.steps.slice(-128);
     const tmp=join(dir,randomUUID()+".tmp");
     writeFileSync(tmp,JSON.stringify(d),{flag:"wx",mode:0o600});
     renameSync(tmp,file);
     return true;
   }catch{return false}
 }
 function latestDraft(device?:string){
   let latest:Draft|undefined;
   try{
     for(const file of readdirSync(dir)){
       if(!/^[a-f0-9]{64}-[a-f0-9]{64}\.draft$/.test(file))continue;
       const path=join(dir,file), d=readDraft(path);
       if(!d)continue;
       const at=d.steps[d.steps.length-1].at;
       if(now-at>=30*day){unlinkSync(path);continue}
       if((!device||device===d.device)&&file.startsWith(journey+"-")&&(!latest||at>latest.steps[latest.steps.length-1].at))latest=d;
     }
   }catch{return}
   if(!latest)return;
   return {...latest,status:latest.steps.at(-1)?.outcome==="closed"?"closed":"unfinished",
     scope:"Local activity only. No verdict. Review the observed steps and confirm findings against evidence before publishing."};
 }
 return {record,report,step,latestDraft};
}
