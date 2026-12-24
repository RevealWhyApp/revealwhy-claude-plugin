import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { checkList } from './jobs.mjs';

export function schedule(data) {
  if (!data?.version || !data.jobs?.length) throw Error('No saved journeys. Check the selected product in RevealWhy.');
  const { list } = checkList({ jobs: data.jobs, roles: data.roles });
  if (!list) throw Error('Invalid journey list. Refresh it in RevealWhy.');
  const ordered = new Map(),
    byId = new Map(list.jobs.map((j) => [j.id, j]));
  function add(j) {
    if (ordered.has(j.id)) return true;
    if (j.archived || (j.chain && !add(byId.get(j.chain.after)))) return false;
    ordered.set(j.id, j);
    return true;
  }
  for (const j of list.jobs) add(j);
  const jobs = [...ordered.values()];
  if (!jobs.length) throw Error('No active journeys.');
  return { ...list, jobs };
}

export async function connected({ call, one, keyFile, link, repoDir, readJson, safeId, linkedKey }) {
  const local = link();
  if (!local?.productId || !safeId(local.productId)) throw Error('Connect this folder to RevealWhy first.');
  const stored = linkedKey ? linkedKey(local.productId) : readJson(keyFile(local.productId), null);
  if (!stored?.key || stored.host !== local.host || !stored.site) throw Error('Reconnect this product with a verified website.');
  const host = new URL(stored.host);
  if (host.protocol !== 'https:' && !['localhost', '127.0.0.1'].includes(host.hostname)) throw Error('Invalid connection.');
  const site = new URL(stored.site);
  const name = stored.productName;
  if (stored.expiresAt && Date.parse(stored.expiresAt) <= Date.now()) throw Error('Access expired. Reconnect this product.');
  const canRun = stored.scopes?.includes('run:tests') ?? null;
  if (one('--session') && canRun === false)
    throw Error('Reconnect with Read checks and Run tests permissions.');
  const product = one('--product')?.toLowerCase().trim();
  if (
    !product ||
    (![name, site.hostname, site.origin].some((x) => x.toLowerCase() === product) &&
      !(product === name.toLowerCase().split(/\s/)[0] && site.hostname.split('.').includes(product)))
  )
    throw Error('Confirm the connected product name and site before running.');
  const base = '/api/projects/' + local.productId + '/jobs';
  const dir = path.join(repoDir(), '.job-check');
  const mode = one('--session');
  if (!mode) {
    const r = await call(host.origin, 'GET', base, { token: stored.key });
    if (r.status !== 200) throw Error('Cannot read saved journeys. Reconnect with read access.');
    const list = schedule(r.data);
    const version = r.data.version;
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    const save = (file, v) => fs.writeFileSync(path.join(dir, file), JSON.stringify(v, null, 2), { mode: 0o600 });
    // the product's patience setting stays beside its list: visitor/patience.mjs reads it for a role
    save('jobs.json', { ...list, ...(r.data.visitorPatience ? { visitorPatience: r.data.visitorPatience } : {}) });
    save('jobs-version.json', { productId: local.productId, version });
    const walks = list.jobs.flatMap((j) =>
      (j.devices ?? ['computer']).map((device) => ({
        id: j.id,
        device,
        role: j.role,
        goal: j.goal,
        after: j.chain?.after,
        session: randomUUID(),
      })),
    );
    const batch = randomUUID();
    const run = path.join(dir, 'runs', batch);
    fs.mkdirSync(run, { recursive: true, mode: 0o700 });
    fs.writeFileSync(path.join(run, 'plan.json'), JSON.stringify({ productId: local.productId, version, walks }), {
      mode: 0o600,
    });
    return { ok: true, product: name, site: site.origin, version, journeys: list.jobs.length, canRun, canSave: stored.scopes?.includes("write:job_import") ?? null, walks, batch, run };
  }
  if (!/^[a-f0-9-]{36}$/.test(mode)) throw Error('Invalid walk session.');
  const version = Number(one('--version')),
    id = one('--id'),
    device = one('--device');
  const saved = readJson(path.join(dir, 'jobs-version.json'), null);
  if (!saved || saved.productId !== local.productId || saved.version !== version) throw Error('Reload the saved journeys.');
  const batch = one('--batch');
  if (!/^[a-f0-9-]{36}$/.test(batch ?? '')) throw Error('Use the batch from the journey plan.');
  const run = path.join(dir, 'runs', batch);
  const plan = readJson(path.join(run, 'plan.json'));
  if (!plan) throw Error('Batch not found. Use the same working folder and batch as the original plan.');
  if (plan.productId !== local.productId || plan.version !== version) throw Error('This batch belongs to another product or list version.');
  const walk = plan.walks.find(w=>w.session===mode);
  if (!walk) throw Error('Session ID is not in this batch. Use the session and batch together from the same plan.json. Listing journeys creates a new batch.');
  if (walk.id !== id || walk.device !== device) throw Error('Wrong walk or device for this session. Check the original plan.json.');
  const step = JSON.parse(one('--step') || '{}');
  const r = await call(host.origin, 'POST', base + '/walk', {
    token: stored.key,
    json: { id, version, device, site: site.origin, session: mode, publicOnly: one('--access')==='public', step },
  });
  if (r.status !== 200) {
    const code = r.data?.code;
    if (r.status === 401 || r.status === 403) throw Error('Reconnect with Run tests permission.');
    throw Error(/^[a-z_]{1,60}$/.test(code ?? '') ? code : 'Connected browser unavailable. Check the server version.');
  }
  if (r.data.stopped) return { ok: true, stopped: true };
  if (!Number.isSafeInteger(r.data.step) || !r.data.image?.startsWith('iVBORw0KGgo')) throw Error('Missing screenshot.');
  const folder = path.join(run, mode);
  fs.mkdirSync(folder, { recursive: true, mode: 0o700 });
  const screenshot = path.join(folder, r.data.step + '.png');
  fs.writeFileSync(screenshot, Buffer.from(r.data.image, 'base64'), { mode: 0o600, flag: 'wx' });
  const entry = {
    id, device, sessionSignal: r.data.signedIn === true,
    line: r.data.step,
    action: step.action,
    screen: site.origin,
    screenshot: path.basename(screenshot),
    name: step.name,
    label: step.label,
    option: step.option,
    direction: step.direction,
    in: step.in,
  };
  fs.appendFileSync(path.join(folder, 'actions.jsonl'), JSON.stringify(entry) + '\n', { mode: 0o600 });
  if (step.action === "signin" && !entry.sessionSignal) return { ok: false, screenshot, line: entry.line, sessionSignal: false, error: "Sign-in unconfirmed. Stop and review the screen before continuing." };
  return { ok: true, screenshot, line: entry.line, sessionSignal: r.data.signedIn === true };
}
