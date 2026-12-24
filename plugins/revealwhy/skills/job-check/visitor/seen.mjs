/**
 * job-check seen: what a person can see on the screen now, and what a step asked of them. No model call: one probe run
 * in the page, and arithmetic on what it returns.
 *
 *   SEEN_PROBE        run in the page (or one of the product's frames): the visible, uncovered words and controls of the
 *                     screen, each control with its box, text size and contrast
 *   salience          how much a control stands out: size, contrast and position (an ordering, not a prediction)
 *   shownTo           what the visitor is given: the screen's words, and its most prominent controls in that order
 *   candidatesOf      the controls that competed for the choice at a step, and which one was chosen (for a fork)
 *   loadOf, loadWords what a step asked: how much competes on the screen, and the size, contrast and place of the control
 *                     that was needed, as numbers and as one sentence for a finding
 */

/**
 * Runs in the page. Returns { vw, vh, scrollY, words, text, controls: [{ line, name, x, y, w, h, fontPx, contrast, filled }] }.
 * Boxes are in the top screen's CSS pixels. In a frame `at` is where the frame sits on the visible screen and how big that
 * screen is ({ x, y, vw, vh }): only the part of the frame that is in view counts. A contrast it cannot measure (a picture
 * or gradient behind the text) is null, never a guess.
 */
export const SEEN_PROBE = (at) => {
  const ox = at?.x ?? 0;
  const oy = at?.y ?? 0;
  // the visible area, not the layout: on a phone a page wider than the screen has a layout of its own width (innerWidth
  // 1008 on a 390 px screen), and only the visual viewport is what the person and the screenshot see
  const vv = !at && window.visualViewport ? visualViewport : null;
  const X0 = vv ? vv.offsetLeft : Math.max(0, -ox);
  const Y0 = vv ? vv.offsetTop : Math.max(0, -oy);
  const VW = vv ? vv.width : at?.vw ? Math.min(innerWidth, at.vw - ox) - X0 : innerWidth;
  const VH = vv ? vv.height : at?.vh ? Math.min(innerHeight, at.vh - oy) - Y0 : innerHeight;
  if (VW <= 0 || VH <= 0) return { vw: 0, vh: 0, scrollY: 0, layoutScrollY: 0, panX: 0, panY: 0, words: 0, text: '', controls: [] };
  const cv = document.createElement('canvas');
  cv.width = cv.height = 1;
  const ctx = cv.getContext('2d', { willReadFrequently: true });
  const memo = new Map();
  // any CSS colour the browser knows (oklch too): painted on one pixel and read back
  const rgba = (css) => {
    if (memo.has(css)) return memo.get(css);
    let out = null;
    try {
      ctx.clearRect(0, 0, 1, 1);
      ctx.fillStyle = '#000';
      ctx.fillStyle = css;
      ctx.fillRect(0, 0, 1, 1);
      const d = ctx.getImageData(0, 0, 1, 1).data;
      out = [d[0], d[1], d[2], d[3] / 255];
    } catch {
      out = null;
    }
    memo.set(css, out);
    return out;
  };
  const lum = ([r, g, b]) => {
    const f = (v) => {
      const s = v / 255;
      return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
    };
    return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
  };
  const ratio = (a, b) => {
    const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p);
    return (x + 0.05) / (y + 0.05);
  };
  // the solid colour behind an element: its own or the nearest ancestor's; null when a picture or gradient is in between
  const behind = (e) => {
    for (let c = e; c; c = c.parentElement) {
      const s = getComputedStyle(c);
      if (s.backgroundImage && s.backgroundImage !== 'none') return null;
      const bg = rgba(s.backgroundColor);
      if (bg && bg[3] > 0.5) return bg;
    }
    return [255, 255, 255, 1];
  };
  const contrastOf = (e) => {
    const s = getComputedStyle(e);
    const ink = rgba(s.color);
    const own = rgba(s.backgroundColor);
    const filled = !!own && own[3] > 0.5;
    const bg = behind(e);
    const around = e.parentElement ? behind(e.parentElement) : [255, 255, 255, 1];
    if (!ink || !bg) return { contrast: null, filled };
    let best = ratio(ink, bg);
    // a filled button also stands out as a shape against what is around it
    if (filled && around) best = Math.max(best, ratio(own, around));
    return { contrast: Math.round(best * 10) / 10, filled: filled && !!around && ratio(own, around) > 1.2 };
  };
  const onScreen = (r) => r.width >= 1 && r.height >= 1 && r.bottom > Y0 && r.right > X0 && r.top < Y0 + VH && r.left < X0 + VW;
  const hitAt = (r) => document.elementFromPoint(Math.min(Math.max(r.left + r.width / 2, X0), X0 + VW - 1), Math.min(Math.max(r.top + r.height / 2, Y0), Y0 + VH - 1));
  // controls: the same rule as the driver's own list (in the screen, visible, centre not covered)
  const controls = [];
  for (const e of document.querySelectorAll('a,button,summary,[tabindex="0"],[role=radio],[role=checkbox],[role=button],[role=link],[role=tab],[role=menuitem],[role=option],input,select,textarea')) {
    const r = e.getBoundingClientRect();
    if (!onScreen(r) || !e.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue;
    const t = hitAt(r);
    if (!t || !(t === e || e.contains(t) || t.contains(e) || (e.labels && Array.from(e.labels).some((l) => l.contains(t))))) continue;
    const name = (e.getAttribute('aria-label') || (e.tagName === 'INPUT' && /^(submit|button)$/.test(e.type) ? e.value : '') || e.innerText || e.getAttribute('placeholder') || e.getAttribute('title') || e.getAttribute('name') || '').trim().slice(0, 60);
    controls.push({
      line: `${e.tagName.toLowerCase()}${e.getAttribute('role') ? `[${e.getAttribute('role')}]` : ''}${e.type ? `(${e.type})` : ''}: ${name}`,
      name,
      x: Math.round(r.left - (at ? 0 : X0) + ox),
      y: Math.round(r.top - (at ? 0 : Y0) + oy),
      w: Math.round(r.width),
      h: Math.round(r.height),
      fontPx: Math.round(parseFloat(getComputedStyle(e).fontSize) * 10) / 10 || null,
      ...(e.closest('nav,[role=navigation],[role=menu],[role=menubar]') ? { menu: true } : {}),
      ...contrastOf(e),
    });
    if (controls.length >= 200) break;
  }
  // words: text a person can read now, in reading order: in the screen, visible, and not under something else
  // words split by inline marks inside one block ("$<b>12</b>") are joined as they are read, not pulled apart
  let text = '';
  let visited = 0;
  let lastBlock = null;
  let gap = true; // something between this text and the last one that reads as a space
  const blockOf = (e) => {
    let c = e;
    while (c.parentElement && /^(inline|contents)$/.test(getComputedStyle(c).display)) c = c.parentElement;
    return c;
  };
  const walker = document.createTreeWalker(document.body ?? document.documentElement, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
  const range = document.createRange();
  for (let n = walker.nextNode(); n && visited < 6000 && text.length < 6000; n = walker.nextNode()) {
    if (n.nodeType === 1) {
      if (n.tagName === 'BR') gap = true;
      continue;
    }
    visited += 1;
    const s = n.nodeValue.replace(/\s+/g, ' ').trim();
    const p = n.parentElement;
    if (!s) {
      if (n.nodeValue) gap = true;
      continue;
    }
    if (!p || /^(SCRIPT|STYLE|NOSCRIPT|TEMPLATE)$/.test(p.tagName)) continue;
    range.selectNodeContents(n);
    const r = range.getBoundingClientRect();
    if (!onScreen(r) || !p.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue;
    // a message that lets presses through (pointer-events: none) is read all the same; what is at its place cannot tell
    if (getComputedStyle(p).pointerEvents !== 'none') {
      const t = hitAt(r);
      if (!t || !(t === p || p.contains(t) || t.contains(p))) continue;
    }
    const block = blockOf(p);
    text += `${text && (gap || block !== lastBlock || /^\s/.test(n.nodeValue)) ? ' ' : ''}${s}`;
    gap = /\s$/.test(n.nodeValue);
    lastBlock = block;
  }
  // scrollY: the top of the visible area in page pixels. layoutScrollY, panX, panY: the layout's own scroll, and how far the
  // visible area is panned inside it (0 unless the page is wider than the screen)
  return { vw: Math.round(VW), vh: Math.round(VH), scrollY: Math.round(scrollY + Y0), layoutScrollY: Math.round(scrollY), panX: Math.round(X0), panY: Math.round(Y0), words: text ? text.split(/\s+/).length : 0, text, controls };
};

/**
 * Runs in the page: the controls on the visible screen that a fixed or sticky layer covers (a chat window over a
 * link), each with the layer's kind and first words. At most 5. A person cannot see these; the record says they were there.
 */
export const COVERED_PROBE = () => {
  const vv = window.visualViewport;
  const X0 = vv ? vv.offsetLeft : 0;
  const Y0 = vv ? vv.offsetTop : 0;
  const VW = vv ? vv.width : innerWidth;
  const VH = vv ? vv.height : innerHeight;
  const out = [];
  for (const e of document.querySelectorAll('a,button,[role=button],[role=link],[role=tab],[role=menuitem],input[type=submit],input[type=button]')) {
    const r = e.getBoundingClientRect();
    const cx = r.left + r.width / 2;
    const cy = r.top + r.height / 2;
    if (r.width < 1 || r.height < 1 || cx < X0 || cy < Y0 || cx > X0 + VW || cy > Y0 + VH || !e.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue;
    const t = document.elementFromPoint(cx, cy);
    if (!t || t === e || e.contains(t) || t.contains(e)) continue;
    let layer = null;
    for (let c = t; c && c !== document.body && c !== document.documentElement; c = c.parentElement) if (/^(fixed|sticky)$/.test(getComputedStyle(c).position)) layer = c;
    if (!layer || layer.contains(e)) continue;
    const words = String(layer.innerText || layer.getAttribute('aria-label') || '').replace(/\s+/g, ' ').trim().slice(0, 120);
    const marks = `${words} ${layer.id} ${typeof layer.className === 'string' ? layer.className : ''} ${layer.getAttribute('aria-label') ?? ''}`;
    const kind = /cookie|consent|gdpr|ccpa|privacy (settings|preferences|choices)|accept all|reject all|onetrust|cookiebot|didomi|usercentrics/i.test(marks) ? 'consent' : /\b(chat|intercom|drift|zendesk|crisp|tawk)\b/i.test(marks) ? 'chat' : 'other';
    const name = (e.getAttribute('aria-label') || (e.tagName === 'INPUT' ? e.value : '') || e.innerText || e.getAttribute('title') || '').replace(/\s+/g, ' ').trim().slice(0, 60);
    if (name) out.push({ control: name, by: { kind, words } });
    if (out.length >= 5) break;
  }
  return out;
};

/** How many controls a first look takes in, by device. The rest are on the screen and in the picture, but not listed. */
export const GLANCE = { phone: 10, tablet: 12, desktop: 16 };

const clamp01 = (x) => Math.min(1, Math.max(0, x));
/**
 * How much a control stands out on its screen, 0 to 1: its size (against 4% of the screen, a wide primary button), its
 * contrast (text against its background, or a filled shape against what is around it; a filled shape counts for more
 * than bare text of the same contrast), and its place (higher is earlier;
 * a little earlier on the left). Small print is marked down. An ordering rule, not a model of the eye.
 */
export function salience(c, { vw, vh }) {
  const size = Math.sqrt(clamp01((c.w * c.h) / (0.04 * vw * vh)));
  const ratio = c.contrast === null || c.contrast === undefined ? 0.4 : clamp01((c.contrast - 1) / 6);
  // a filled shape reads as a button whatever its text contrast
  const contrast = c.filled ? clamp01(Math.max(ratio, 0.5) + 0.15) : ratio;
  const place = clamp01(1 - (c.y + c.h / 2) / vh) * 0.8 + clamp01(1 - (c.x + c.w / 2) / vw) * 0.2;
  const small = c.fontPx && c.fontPx < 12 ? 0.7 : 1;
  return Math.round((0.4 * size + 0.35 * contrast + 0.25 * place) * small * 1000) / 1000;
}

const ranked = (snapshot) =>
  snapshot.controls
    .map((c, i) => ({ c, i, s: salience(c, snapshot) }))
    .sort((a, b) => b.s - a.s || a.i - b.i);

/**
 * What the visitor is given for a screen: its visible words (at most 2,000 characters), and its controls in order of
 * prominence, cut to what a first look takes in. Names stay exactly as the page has them, so a control the visitor reads
 * in the picture can still be pressed by that name.
 */
export function shownTo(snapshot, { device = 'desktop' } = {}) {
  const glance = GLANCE[device] ?? GLANCE.desktop;
  const lines = [...new Set(ranked(snapshot).map((x) => x.c.line))];
  const more = lines.length - glance;
  return { text: String(snapshot.text ?? '').slice(0, 2000), controls: lines.slice(0, glance), ...(more > 0 ? { moreControls: more } : {}) };
}

const r2 = (x) => Math.round(x * 100) / 100;
/**
 * What a step asked of a person, from the screen they were looking at (`snapshot`, taken before the action).
 *   target      the pressed control: { name, box: { x, y, w, h, scrollY } } (as the driver logs targetBox)
 *   screensDown how far down the page it sat, in screens (the driver's own measure)
 *   previous    where the previous action landed, in page pixels, or null
 *   scrolled    screens the visitor scrolled looking for it
 * Returns { controls, words, needed? }. Anything not measured is null.
 */
export function loadOf({ snapshot, device = 'desktop', target = null, screensDown = null, previous = null, scrolled = 0 }) {
  const out = { controls: snapshot.controls.length, words: snapshot.words };
  if (!target?.box) return out;
  const b = target.box;
  const pageY = b.y + (b.scrollY ?? snapshot.layoutScrollY ?? snapshot.scrollY); // the driver's box is in layout pixels
  const order = ranked(snapshot);
  // the same control on the screen the visitor saw: same place on the page (the screen may have been scrolled since)
  const hit = order.findIndex(({ c }) => Math.abs(c.x + (snapshot.panX ?? 0) + c.w / 2 - (b.x + b.w / 2)) <= 8 && Math.abs(c.y + snapshot.scrollY + c.h / 2 - (pageY + b.h / 2)) <= 8);
  const match = hit >= 0 ? order[hit].c : null;
  const glance = GLANCE[device] ?? GLANCE.desktop;
  const wasOnScreen = pageY + b.h / 2 >= snapshot.scrollY && pageY + b.h / 2 <= snapshot.scrollY + snapshot.vh;
  out.needed = {
    name: String(target.name ?? '').slice(0, 60),
    w: Math.round(b.w),
    h: Math.round(b.h),
    fontPx: match?.fontPx ?? null,
    contrast: match?.contrast ?? null,
    rank: match ? hit + 1 : null,
    of: snapshot.controls.length,
    shown: !!match && hit < glance,
    // where it sat on the visible screen (0 the top edge, 1 the bottom), when it was on it
    fromTop: wasOnScreen ? r2((pageY - snapshot.scrollY) / snapshot.vh) : null,
    screensDown: screensDown === null ? null : r2(screensDown),
    firstScreen: screensDown === null ? null : screensDown < 1,
    fromLastAction: previous ? r2(Math.hypot(b.x + b.w / 2 - previous.x, pageY + b.h / 2 - previous.y) / snapshot.vh) : null,
    scrolled: r2(scrolled),
  };
  return out;
}

/**
 * The controls that competed for a person's choice on a screen: the most prominent ones (as many as a first look takes
 * in), plus the one that was chosen if it was not among them. Each with what makes it stand out, how far it is from where
 * the first look lands (`firstLook`, a point in screen pixels: the attention model's when there is one, else the most
 * prominent control), and whether this visitor chose it. This is what describes a fork afterwards: two visitors on the same
 * screen who chose different controls.
 */
export function candidatesOf(snapshot, { device = 'desktop', target = null, chosenName = null, firstLook = null } = {}) {
  const order = ranked(snapshot);
  if (!order.length) return { firstLook: null, candidates: [] };
  const glance = GLANCE[device] ?? GLANCE.desktop;
  const b = target?.box;
  const pageY = b ? b.y + (b.scrollY ?? snapshot.layoutScrollY ?? snapshot.scrollY) : null;
  let hit = b ? order.findIndex(({ c }) => Math.abs(c.x + (snapshot.panX ?? 0) + c.w / 2 - (b.x + b.w / 2)) <= 8 && Math.abs(c.y + snapshot.scrollY + c.h / 2 - (pageY + b.h / 2)) <= 8) : -1;
  const said = String(chosenName ?? '').trim().toLowerCase();
  if (hit < 0 && said) hit = order.findIndex(({ c }) => c.name.trim().toLowerCase() === said);
  const look = firstLook ?? { x: Math.round(order[0].c.x + order[0].c.w / 2), y: Math.round(order[0].c.y + order[0].c.h / 2), by: 'prominence' };
  const pick = order.map((o, i) => ({ ...o, rank: i + 1 })).filter((o) => o.rank <= glance || o.rank === hit + 1);
  return {
    firstLook: look,
    candidates: pick.map(({ c, s: sal, rank }) => ({
      name: c.name,
      rank,
      salience: sal,
      x: c.x,
      y: c.y,
      w: c.w,
      h: c.h,
      fontPx: c.fontPx ?? null,
      contrast: c.contrast ?? null,
      ...(c.filled ? { filled: true } : {}),
      fromFirstLook: r2(Math.hypot(c.x + c.w / 2 - look.x, c.y + c.h / 2 - look.y) / snapshot.vh),
      ...(rank === hit + 1 ? { chosen: true } : {}),
    })),
  };
}

const f1 = (x) => (Math.round(x * 10) / 10).toFixed(1);
/** One sentence of measured evidence for a finding, from a step's load. Empty when the step pressed nothing. */
export function loadWords(load) {
  const n = load?.needed;
  if (!n) return '';
  const parts = [];
  if (n.screensDown !== null) parts.push(n.firstScreen ? 'in the first screen of the page' : `${f1(n.screensDown)} screens down the page`);
  const look = [`${n.w}\u00d7${n.h} px`];
  if (n.fontPx !== null) look.push(`${n.fontPx} px text`);
  if (n.contrast !== null) look.push(`contrast ${n.contrast}:1`);
  parts.push(look.join(', '));
  parts.push(n.rank !== null ? `number ${n.rank} of ${n.of} controls on the screen by prominence${n.shown ? '' : ' (not among those a first look takes in)'}` : `one of ${n.of} controls on the screen`);
  parts.push(`on a screen of ${load.words} words`);
  if (n.scrolled > 0) parts.push(`reached after scrolling ${f1(n.scrolled)} screens`);
  if (n.fromLastAction !== null) parts.push(`${f1(n.fromLastAction)} screens from the previous action`);
  return `"${n.name}" was ${parts.join(', ')}.`;
}
