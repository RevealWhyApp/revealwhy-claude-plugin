#!/usr/bin/env node
/**
 * job-check attention: where a newcomer's eyes go first on each screen of a walk, from RevealWhy's attention model.
 *
 * OFF unless all of these hold:
 *   - this repository is connected to RevealWhy (<repo>/.job-check/revealwhy.json names a product; no secret in it);
 *   - that product's key is stored on this machine (~/.job-check/keys/<productId>.key, written by "/job-check connect");
 *   - the user said yes to sending this walk's screenshots (--yes), after being told they leave the machine.
 * Off, it sends nothing and says why. It never reads an account file and never prints a key.
 *
 *   node attention.mjs --screens <walk folder> [--repo <repository folder>] [--yes]
 * prints {"on":false,"why":…} or {"on":true,"file":"<walk folder>/attention.json","screens":n}
 *
 * The model sits behind one interface, a provider: { name, look(pngBuffer, meta) → { hotspots:[{x,y,w,h,share}], firstLook } }.
 * Providers: "local" (JC_ATTENTION_PROVIDER=local JC_ATTENTION_URL=http://127.0.0.1:8090: RevealWhy's model started on this
 * machine, see visitor/attention-local.mjs; nothing is sent anywhere, so it needs no account and no yes), "revealwhy" (the default; the service call comes with the connect path, and until then it reports itself off)
 * and "stub" (JC_ATTENTION_PROVIDER=stub, for the self-test: one fixed hotspot, no network).
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { loopbackUrl, localReady, localAttention } from './visitor/attention-local.mjs';

export const PROVIDERS = {
  stub: {
    name: 'stub',
    ready: () => ({ ok: true }),
    async look(png, meta) {
      return { hotspots: [{ x: 0.4, y: 0.1, w: 0.2, h: 0.1, share: 0.5 }], firstLook: `top of ${meta.screenshot}` };
    },
  },
  revealwhy: {
    name: 'revealwhy',
    ready: () => ({ ok: false, why: 'the RevealWhy attention call is not in this version of job-check yet' }),
    async look() {
      throw new Error('not available');
    },
  },
};

/** Whether attention may run here, and why not. Reads only the link file and whether the key file exists. */
export function attentionState({ repo = process.cwd(), home = os.homedir(), yes = false, provider = process.env.JC_ATTENTION_PROVIDER || 'revealwhy', env = process.env } = {}) {
  // lane 6: the model on this machine (visitor/attention-local.mjs). Nothing leaves the machine, so no account, key or yes.
  if (provider === 'local') {
    const base = loopbackUrl(env.JC_ATTENTION_URL);
    return base ? { on: true, local: base } : { on: false, why: 'off: the local attention model needs JC_ATTENTION_URL, an http address on this machine (http://127.0.0.1:8090)' };
  }
  let link = null;
  try {
    link = JSON.parse(fs.readFileSync(path.join(repo, '.job-check', 'revealwhy.json'), 'utf8'));
  } catch {
    return { on: false, why: 'off: attention needs a RevealWhy account, and this repository is not connected ("/job-check connect")' };
  }
  const id = String(link?.productId ?? '');
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(id)) return { on: false, why: 'off: .job-check/revealwhy.json names no product' };
  if (!fs.existsSync(path.join(home, '.job-check', 'keys', `${id}.key`))) return { on: false, why: `off: no key for ${link.productName ?? id} on this machine ("/job-check connect" to join)` };
  const p = PROVIDERS[provider];
  if (!p) return { on: false, why: `off: unknown attention provider "${provider}"` };
  const r = p.ready();
  if (!r.ok) return { on: false, why: `off: ${r.why}` };
  if (!yes) return { on: false, why: `off until you say yes: this walk's screenshots would be sent to RevealWhy (${link.productName ?? id})`, ask: true };
  return { on: true, provider: p, link };
}

export async function attentionFor(walk, opts = {}) {
  const st = attentionState(opts);
  if (!st.on) return st;
  if (st.local) {
    const ready = await localReady(st.local);
    if (!ready.ok) return { on: false, why: `off: ${ready.why}` };
    const a = await localAttention(walk, st.local);
    const file = path.join(walk, 'attention.json');
    fs.writeFileSync(file, JSON.stringify({ provider: 'local', model: a.model, screens: a.screens, skipped: a.skipped }, null, 1));
    return { on: true, file, screens: a.screens.length };
  }
  const shots = fs.readdirSync(walk).filter((f) => /^\d{3}\.png$/.test(f)).sort();
  const screens = [];
  for (const s of shots) screens.push({ screenshot: s, ...(await st.provider.look(fs.readFileSync(path.join(walk, s)), { screenshot: s })) });
  const file = path.join(walk, 'attention.json');
  fs.writeFileSync(file, JSON.stringify({ provider: st.provider.name, product: st.link.productId, screens }, null, 1));
  return { on: true, file, screens: screens.length };
}

// run directly, through a link too (plugins/job-check points here): the real paths are compared
const realOf = (p) => {
  try {
    return fs.realpathSync(p);
  } catch {
    return path.resolve(p);
  }
};
if (process.argv[1] && realOf(process.argv[1]) === realOf(new URL(import.meta.url).pathname)) {
  const a = process.argv.slice(2);
  const one = (k) => (a.includes(k) ? a[a.indexOf(k) + 1] : undefined);
  const walk = one('--screens');
  if (!walk) {
    console.log(JSON.stringify({ on: false, why: 'usage: node attention.mjs --screens <walk folder> [--repo <folder>] [--yes]' }));
    process.exit(2);
  }
  const out = await attentionFor(path.resolve(walk), { repo: path.resolve(one('--repo') ?? process.cwd()), yes: a.includes('--yes') });
  const { provider, link, ...shown } = out;
  console.log(JSON.stringify(shown));
}
