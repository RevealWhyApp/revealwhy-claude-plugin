/**
 * job-check attention, on this machine: RevealWhy's attention model (the repository's attention-service/, `rwattn`:
 * numpy and Pillow on a CPU, weights included) started beside the driver and asked over loopback. The walk's pictures
 * never leave the machine, no account and no key are used, and nothing is paid per screen.
 *
 *   start it:  cd attention-service && python3 -m rwattn.service        (PORT, default 8090)
 *   use it:    JC_ATTENTION_PROVIDER=local JC_ATTENTION_URL=http://127.0.0.1:8090 node attention.mjs --screens <walk folder>
 *
 * What is scored: each step of the walk that chose something (a line of actions.jsonl with `candidates` and `seenOn`), on
 * the picture the visitor was looking at, with the boxes of the controls that competed there. Per step it writes where
 * the first look lands, how likely each competing control is noticed in the first second, and whether the one the visitor
 * chose is inside that first look.
 *
 * The model calls itself provisional (an early estimate). So this supports a finding and is never a finding or a witness.
 * A service that is down, busy or answers badly gives no numbers: nothing is ever made up.
 */
import fs from 'node:fs';
import path from 'node:path';

/** The service's address when it is on this machine (http, loopback), else null. */
export function loopbackUrl(raw) {
  try {
    const u = new URL(String(raw ?? ''));
    if (u.protocol !== 'http:' || !['127.0.0.1', 'localhost', '[::1]'].includes(u.hostname) || u.username || u.password) return null;
    return u.origin;
  } catch {
    return null;
  }
}
/** A control counts as inside the first look when the model gives it at least this chance of being noticed in 1 s. */
export const FIRST_LOOK_NOTICE = 0.5;

const call = async (url, body, ms) => {
  const r = await fetch(url, { ...(body ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {}), signal: AbortSignal.timeout(ms) });
  if (!r.ok) throw new Error(`answered ${r.status}`);
  return r.json();
};
export async function localReady(base) {
  try {
    const h = await call(`${base}/v2/health`, null, 3000);
    return h?.model_loaded ? { ok: true } : { ok: false, why: 'the attention service on this machine has no model loaded' };
  } catch {
    return { ok: false, why: `the attention service on this machine is not answering at ${base} (start it: cd attention-service && python3 -m rwattn.service)` };
  }
}

export async function localAttention(walk, base) {
  let lines = [];
  try {
    lines = fs.readFileSync(path.join(walk, 'actions.jsonl'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
  } catch {
    lines = [];
  }
  const screens = [];
  let skipped = 0;
  let model = null;
  for (const l of lines) {
    if (!Array.isArray(l.candidates) || !l.candidates.length || !/^\d{3}\.png$/.test(String(l.seenOn ?? ''))) continue;
    const vp = l.viewport;
    let png = null;
    try {
      png = fs.readFileSync(path.join(walk, l.seenOn));
    } catch {
      png = null;
    }
    if (!png || !(vp?.width > 0) || !(vp?.height > 0)) {
      skipped += 1;
      continue;
    }
    let a = null;
    try {
      a = await call(
        `${base}/v2/screens:analyze`,
        {
          image: { b64: png.toString('base64') },
          viewport: { width: vp.width, height: vp.height, deviceClass: vp.width < 600 ? 'mobile' : 'desktop' },
          elements: l.candidates.map((c, i) => ({ id: `c${i}`, rect: { x: c.x, y: c.y, w: c.w, h: c.h } })),
          options: { seed: 42 },
        },
        30000,
      );
    } catch {
      a = null;
    }
    if (!a || !Array.isArray(a.elements) || !Array.isArray(a.peaks) || !a.peaks.length) {
      skipped += 1;
      continue;
    }
    const cls = a.deviceClass === 'phone' ? 'phone' : 'desktop';
    model = model ?? { id: String(a.model?.id ?? 'unknown'), version: String(a.model?.version ?? ''), validation: String(a.model?.validation?.[cls] ?? 'unknown') };
    const at = (i, horizon) => {
      const v = a.elements.find((e) => e.id === `c${i}`)?.pNotice?.[horizon];
      return typeof v === 'number' ? v : null;
    };
    const chosen = l.candidates.findIndex((c) => c.chosen);
    const n1 = chosen >= 0 ? at(chosen, '1000') : null;
    screens.push({
      line: l.line,
      screenshot: l.seenOn,
      firstLook: { x: a.peaks[0].x, y: a.peaks[0].y, by: 'attention' },
      needed: chosen >= 0 && n1 !== null ? { noticed1s: n1, noticed3s: at(chosen, '3000'), inFirstLook: n1 >= FIRST_LOOK_NOTICE } : null,
      share: l.candidates.map((c, i) => ({ name: c.name, noticed1s: at(i, '1000'), ...(c.chosen ? { chosen: true } : {}) })),
    });
  }
  return { model, screens, skipped };
}
