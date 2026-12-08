/**
 * probe-copy.js (job-check's own): placeholder and broken copy that shipped to the screen.
 * Reads the visible text only; returns a JSON string. Measured, never inferred: each hit is the exact text found.
 */
(() => {
  const visible = (el) => {
    const r = el.getBoundingClientRect();
    if (!r.width || !r.height) return false;
    const cs = getComputedStyle(el);
    return cs.visibility !== 'hidden' && cs.display !== 'none';
  };
  const PATTERNS = [
    [/\blorem ipsum\b/i, 'lorem ipsum'],
    [/\b(dolor sit amet)\b/i, 'lorem ipsum'],
    [/\[object Object\]/, 'a code value shown as text'],
    [/(^|\s)(undefined|NaN|null)(\s|$)/, 'a code value shown as text'],
    [/\{\{\s*[\w.]+\s*\}\}|\$\{[\w.]+\}|%[sd]\b|__[A-Z_]{3,}__/, 'an unfilled template'],
    [/\b(TODO|TBD|FIXME|XXX)\b/, 'a work note'],
    [/\b(placeholder text|sample text|text goes here|your text here|insert text)\b/i, 'placeholder text'],
  ];
  const hits = [];
  const seen = new Set();
  const walker = document.createTreeWalker(document.body || document.documentElement, NodeFilter.SHOW_TEXT);
  let n = 0;
  while (walker.nextNode() && n < 4000) {
    n++;
    const t = walker.currentNode;
    const el = t.parentElement;
    if (!el || /^(SCRIPT|STYLE|NOSCRIPT|TEMPLATE|CODE|PRE)$/.test(el.tagName) || !visible(el)) continue;
    const text = String(t.textContent || '').replace(/\s+/g, ' ').trim();
    if (!text) continue;
    for (const [re, kind] of PATTERNS) {
      const m = re.exec(text);
      if (!m) continue;
      const key = kind + '|' + text.slice(0, 80);
      if (seen.has(key)) continue;
      seen.add(key);
      let sel = el.tagName.toLowerCase();
      if (el.id) sel += '#' + CSS.escape(el.id);
      hits.push({ kind, text: text.slice(0, 120), found: m[0].trim(), selector: sel });
    }
  }
  return JSON.stringify({ placeholders: hits.slice(0, 20) });
})();
