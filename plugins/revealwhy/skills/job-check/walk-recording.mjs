import { writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import { startRecording, attachRecording } from './vendor/recording.mjs';
import pluginViews from './vendor/views.mjs';
import { analyseViews } from './walk-evidence.mjs';
import player from './vendor/player.mjs';

// The page is data, never executable HTML. Only the pinned player script may run.
// Replayed documents inherit the network restrictions, including styles and pictures.
export function offlinePlayer(record) {
  const encoded = Buffer.from(JSON.stringify(record)).toString('base64');
  const js = player[0].split("\n//# sourceMappingURL=")[0] + `
const r = JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(document.getElementById('events').textContent),c=>c.charCodeAt(0))));
const stage = document.querySelector('main');
const width = Math.min(innerWidth - 32, r.viewport.width);
const height = Math.min(innerHeight - 190, width * r.viewport.height / r.viewport.width);
const view = new rrwebPlayer({target:stage,props:{events:r.frames,width,height:Math.max(150,height),autoPlay:false,skipInactive:false,UNSAFE_replayCanvas:false}});
const marker=document.querySelector('#marker');
function clearMark(){marker.hidden=true}
stage.addEventListener('pointerdown',clearMark,true);
stage.addEventListener('keydown',clearMark,true);
window.addEventListener('resize',clearMark);
const first=r.frames[0].timestamp;
for(const step of r.steps) {
  if(step.at<first||step.at>r.frames.at(-1).timestamp) continue;
  const b=document.createElement('button');
  b.textContent='Step '+step.n;
  b.onclick=()=>{clearMark();view.goto(Math.max(1,step.at-first),false)};
  document.querySelector('nav').append(b);
}
for(const event of r.signals??[]){
  if(event.at<first||event.at>r.frames.at(-1).timestamp) continue;
  const b=document.createElement('button');
  b.textContent=event.kind+' · '+((event.at-first)/1000).toFixed(1)+'s';
  b.onclick=()=>{clearMark();view.goto(Math.max(1,event.at-first-1000),true)};
  document.querySelector('#signals').append(b);
  document.querySelector('#technical').hidden=false;
}
const list=document.querySelector('#list');
const names={h1:'Title',h:'Heading',p:'Paragraph',img:'Image',link:'Link',button:'Button'};
for(const row of r.metrics.blocks){
  const [path,anchor,kind,index]=row.key.split('|');
  const label=(path.split('.').includes('n')?'Navigation · ':'')+(names[kind]||kind)+' '+(Number(index)+1);
  const b=document.createElement('button');
  const at=row.lastChangeAt??row.at;
  const seconds=Math.max(0,at-first)/1000;
  const geometry=row.comparisons ? row.changes+(row.changes===1?' change in ':' changes in ')+row.comparisons+' comparisons' : 'No comparable positions';
  for(const text of ['Screen '+row.screen+' · '+label, row.peak+'% peak · '+(row.visibleMs/1000).toFixed(2)+' s visible', row.taps+(row.taps===1?' tap · ':' taps · ')+geometry,'View at '+seconds.toFixed(1)+' s →']){
    const span=document.createElement('span');
    span.textContent=text;
    b.append(span);
  }
  b.onclick=()=>{
    clearMark();
    view.goto(Math.max(1,at-first+1),false);
    stage.scrollIntoView({block:'center'});
    const frame=stage.querySelector('iframe').getBoundingClientRect();
    const [x,y,w,h]=row.changeRect||row.rect;
    const dx=frame.width/row.width,dy=frame.height/row.height;
    Object.assign(marker.style,{left:scrollX+frame.left+x*dx+'px',top:scrollY+frame.top+y*dy+'px',width:w*dx+'px',height:h*dy+'px'});
    marker.hidden=false;
  };
  list.append(b);
}
if (!list.children.length) list.textContent='No settled blocks measured. Replay the available steps above.';
if (r.metrics.limitedStates) document.querySelector('#limit').textContent='Some blocks exceeded the capture limit.';

`;
  const hash = createHash('sha256').update(js).digest('base64');
  return `<!doctype html><html lang="en"><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'sha256-${hash}'; style-src 'unsafe-inline'; img-src data:; form-action 'none'; base-uri 'none'; frame-src about:">
<meta name="viewport" content="width=device-width, initial-scale=1"><title>RevealWhy · Journey recording</title>
<style>${player[1]}
body{margin:16px;background:#f6f7fa;color:#192034;font:16px system-ui}main{display:grid;justify-content:center}nav{display:flex;gap:6px;overflow:auto;padding:12px 0}nav button,#list button{white-space:nowrap;border:1px solid #ccd;background:white;padding:10px;border-radius:8px;cursor:pointer}
#list{display:grid;gap:6px}#list button{display:grid;grid-template-columns:1fr 1fr 1.5fr auto;align-items:center;text-align:left;gap:8px;font:inherit;white-space:normal;padding:14px}
#list span:first-child{font-weight:600}#list span:last-child{color:#4933cf;font-weight:600}#list button:hover{background:#eeecff}
#marker{position:absolute;pointer-events:none;z-index:5000;outline:3px solid #ee4b26;background:#ff642619}
body{max-width:1366px;margin:16px auto;padding:0 16px}p{color:#474b63;line-height:1.45}
@media(max-width:850px){#list button{grid-template-columns:1fr}#list{font-size:15px}}
</style><strong>RevealWhy · Journey recording</strong>
<p>${record.truncated?'Partial recording · ':''}Local browser check · Inputs masked · External assets blocked</p>
<main></main><nav aria-label="Jump to step"></nav><div id="marker" hidden></div>
<section hidden id="technical"><h2>What happened in the browser?</h2>
<p>Play from just before an error. A nearby error may be unrelated to the problem.</p><nav id="signals"></nav></section>
<h2>What was on screen?</h2>
<p>Choose a block to see its last change in position or size, or its clearest view. Visible time counts active intervals with at least half the block in view. Only fully visible bounds at the same scroll position are compared.</p>
<p>Blocks may group repeated items. Outlines are approximate. Visibility does not show where a person looked. <span id="limit"></span></p>
<div id="list"></div><div hidden id="events">${encoded}</div>
<script>${js}</script></html>`;
}

export async function beginWalk({context,page,origin,values,out,attached=false,rewind=false}) {
  const viewport = page.viewportSize();
  if (!viewport || !/^https?:/.test(origin)) return null;
  const handle = await startRecording(context, {rewind,pluginOrigin:origin,pluginViews,viewport,values,caps:{bytes:16*1024*1024,frames:50000}});
  if (!handle) return null;
  if (attached) await attachRecording(page, origin, pluginViews);
  // Keep only categories from the main page. Never capture URLs, headers, messages or bodies.
  const signals=[];
  const note=kind=>{
    try {
      if(new URL(page.url()).origin!==origin)return;
      signals.push({kind,at:Date.now()});
      if(signals.length>100)signals.shift();
    } catch {}
  };
  const response=r=>{
    try {
      if(r.status()>=400 && r.status()<=599 && r.frame()===page.mainFrame() && new URL(r.url()).origin===origin)
        note('HTTP '+r.status());
    } catch {}
  };
  const error=()=>note('Page error');
  page.on('response',response);
  page.on('pageerror',error);
  return {
    step: (n,url) => handle.step(n,url),
    async save(current) {
      page.off('response',response);
      page.off('pageerror',error);
      // Flush the final batch before cleanup or browser shutdown.
      await current.evaluate(() => { window.__rwFlushWalk?.(); });
      await handle.drain();
      const rec = handle.finish();
      if (!rec || !rec.frames.some(e=>e.type===2)) return {saved:false,reason:handle.whyNone() || 'No complete screen'};
      const end = Math.max(Date.now(),rec.frames.at(-1).timestamp+1);
      rec.frames.push({type:5,timestamp:end,data:{tag:'end',payload:null}});
      rec.metrics = analyseViews(rec.frames);
      const metrics = join(out,'journey.metrics.json');
      const json = join(out,'journey.rrweb.gz'), html = join(out,'journey.html');
      if (existsSync(metrics)||existsSync(json)||existsSync(html)) return {saved:false,reason:'Use a fresh walk folder'};
      const options = {mode:0o600,flag:'wx'};
      const local=signals.filter(e=>e.at>=rec.frames[0].timestamp && (!rewind||e.at>=end-120000));
      writeFileSync(html,offlinePlayer({...rec,signals:local}),options);
      writeFileSync(json,gzipSync(JSON.stringify(rec)),options);
      writeFileSync(metrics,JSON.stringify(rec.metrics,null,2),options);
      return {saved:true,html,metrics,signals:local,events:rec.frames.length,truncated:rec.truncated};
    }
  };
}
