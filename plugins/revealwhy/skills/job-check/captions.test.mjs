import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {manifestOf} from './connect.mjs';

test('preview and upload apply the same 120-unit limit without changing local observations',t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'rw-caption-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const save=(name,obj)=>fs.writeFileSync(path.join(dir,name+'.json'),JSON.stringify(obj));
  const captions=['a'.repeat(121),'x'.repeat(119)+'🧭','First screen '+ 'x'.repeat(120),'z'.repeat(120)+' more','Short'];
  const steps=captions.map(caption=>({caption,why:caption}));
  save('job-check-result',{schema:'job-check-result/2',jobs:[{runs:[{steps}]}],findings:[]});
  save('findings',{}); save('inventory',{});
  const first=manifestOf(dir);
  const frames=first.manifest.result.jobs[0].runs[0].steps;
  assert.deepEqual(frames.map(f=>f.caption),['a'.repeat(120),'x'.repeat(119),'First screen','z'.repeat(120),'Short']);
  assert.deepEqual(frames.map(f=>f.why),captions);
  assert.equal(first.sha,manifestOf(dir).sha);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(dir,'job-check-result.json'))).jobs[0].runs[0].steps,steps);
});

test('a step whose screenshot repeats an earlier one cites the kept file, so its picture is not lost',t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'rw-dup-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  fs.mkdirSync(path.join(dir,'w'));
  const png=n=>Buffer.concat([Buffer.from([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a]),Buffer.from('frame '+n)]);
  fs.writeFileSync(path.join(dir,'w/001.png'),png('home')); fs.writeFileSync(path.join(dir,'w/003.png'),png('home')); fs.writeFileSync(path.join(dir,'w/005.png'),png('login'));
  const steps=[{step:1,shot:'w/001.png'},{step:3,shot:'w/003.png'},{step:5,shot:'w/005.png'}];
  const save=(name,obj)=>fs.writeFileSync(path.join(dir,name+'.json'),JSON.stringify(obj));
  save('job-check-result',{schema:'job-check-result/2',jobs:[{runs:[{steps,cite:[{step:3,shot:'w/003.png'}],firstShot:'w/001.png',stopShot:'w/003.png'}]}],findings:[{evidence:[{shot:'w/003.png'}]}]});
  save('findings',{findings:[{evidence:[{shot:'w/003.png'}]}]}); save('inventory',{});
  const {manifest}=manifestOf(dir);
  assert.deepEqual(manifest.files.map(f=>f.path),['w/001.png','w/005.png']);
  const run=manifest.result.jobs[0].runs[0];
  assert.deepEqual(run.steps.map(s=>s.shot),['w/001.png','w/001.png','w/005.png']);
  assert.equal(run.cite[0].shot,'w/001.png'); assert.equal(run.stopShot,'w/001.png');
  assert.equal(manifest.result.findings[0].evidence[0].shot,'w/001.png');
  assert.equal(manifest.findings.findings[0].evidence[0].shot,'w/001.png');
});
