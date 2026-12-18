// Local review cues, not accessibility failures or evidence of human attention.
// Only visible geometry and numbers leave the page. No selectors, text or values.
(() => {
  const cues = [], counts = {}, filled = [];
  const flag = (kind, r, value) => {
    counts[kind] = (counts[kind] || 0) + 1;
    if (cues.length < 60) cues.push({kind, x: Math.round(r.x), y: Math.round(r.y), value});
  };
  const controls = 'a[href],button,summary,input,textarea,select,[role=button],[role=link]';
  for (const e of document.querySelectorAll('body *')) {
    const control = e.matches(controls);
    const text = Array.from(e.childNodes).some(n => n.nodeType === 3 && n.nodeValue.trim());
    if (!control && !text) continue;
    const r = e.getBoundingClientRect();
    if (!r.width || !r.height || r.right <= 0 || r.left >= innerWidth || r.top >= innerHeight || r.bottom <= 0) continue;
    const s = getComputedStyle(e);
    if (s.visibility !== 'visible' || s.opacity === '0') continue;
    const x = (Math.max(0,r.left)+Math.min(innerWidth,r.right))/2;
    const y = (Math.max(0,r.top)+Math.min(innerHeight,r.bottom))/2;
    if (!e.contains(document.elementFromPoint(x,y))) continue;
    const size = parseFloat(s.fontSize);
    if (text && size < 14) flag('smallText',r,size);
    if (text && parseFloat(s.letterSpacing) < -0.035*size) flag('tightType',r,parseFloat(s.letterSpacing));
    const underline = s.textDecorationLine.includes('underline');
    if (!control) {
      if (underline && !e.closest(controls+',label') && !e.querySelector(controls)) flag('looksClickable',r);
      continue;
    }
    if (e.matches(':disabled,[aria-disabled=true]')) continue;
    if (Math.min(r.width,r.height)<44 && !e.matches('input[type=checkbox],input[type=radio]'))
      flag('compactTarget',r,Math.round(Math.min(r.width,r.height)));
    const paint = s.backgroundColor;
    const solid = paint !== 'rgba(0, 0, 0, 0)' && paint !== getComputedStyle(e.parentElement).backgroundColor;
    if (!underline && !solid && !parseFloat(s.borderBottomWidth) && e.matches('a[href],[role=link]') && !e.closest('nav'))
      flag('subtleLink',r);
    if (solid && e.matches('button,a[href],[role=button]') && e.closest('main') && !e.closest('nav') && r.height>=36)
      filled.push({paint,r});
  }
  for(const a of filled) if(filled.filter(b=>b.paint===a.paint).length>1)
    flag('sameFill',a.r);
  return JSON.stringify({width:innerWidth,height:innerHeight,counts,cues});
})()
