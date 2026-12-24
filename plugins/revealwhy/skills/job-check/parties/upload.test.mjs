import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { manifestOf, RESULT_SCHEMA } from '../connect.mjs';
import { observed, storiesOfRun, storyOf } from './story.mjs';

// a 1x1 PNG: the upload only takes real picture types
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');

test('a run that walked a chain is previewed and uploaded with its stories and both sides\' frames', () => {
  const run = fs.mkdtempSync(path.join(os.tmpdir(), 'upload-'));
  const dir = path.join(run, 'direct');
  for (const f of ['lead/004.png', 'lead/009.png']) {
    fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true });
    fs.writeFileSync(path.join(dir, f), PNG);
  }
  const h = { id: 'T2', from: 'T1', to: 'T2', fromRole: 'lead', toRole: 'teammate', gives: 'invite', channel: 'mailbox_page', withinSeconds: 20, reference: 'RW-abcdef' };
  const plan = { scenario: { id: 's', name: 'S' }, variant: { id: 'direct', say: 'x' }, site: 'http://127.0.0.1:1', legs: [{ id: 'T1', role: 'lead' }, { id: 'T2', role: 'teammate', after: 'T1' }], handovers: [h] };
  const at = (s) => new Date(Date.UTC(2026, 11, 22, 10, 0, s)).toISOString();
  const events = [
    { kind: 'leg_started', leg: 'T1', at: at(0) }, { kind: 'leg_ended', leg: 'T1', at: at(5), finished: 'yes', understood: 'not_checked', by: 'agent', frames: ['lead/004.png'] },
    observed({ handover: h, side: 'left', text: 'Harbor RW-abcdef', frame: path.join(dir, 'lead/004.png'), at: at(6), root: dir }),
    observed({ handover: h, side: 'arrived', text: 'invited you to Harbor RW-abcdef', frame: path.join(dir, 'lead/009.png'), at: at(9), root: dir, by: 'mailbox' }),
  ];
  fs.writeFileSync(path.join(dir, 'story.json'), JSON.stringify(storyOf(plan, events)));
  // what "connect.mjs result" writes, with the stories its hook adds
  const stories = storiesOfRun(run);
  fs.writeFileSync(path.join(run, 'job-check-result.json'), JSON.stringify({ schema: RESULT_SCHEMA, site: 'http://127.0.0.1:1', jobs: [], findings: [], stories }));
  fs.writeFileSync(path.join(run, 'findings.json'), JSON.stringify({ findings: [] }));
  fs.writeFileSync(path.join(run, 'inventory.json'), JSON.stringify({ jobs: [] }));
  const m = manifestOf(run);
  assert.equal(m.error, undefined);
  assert.deepEqual(m.manifest.result.stories, stories);
  assert.deepEqual(m.files.filter((f) => f.role === 'shot').map((f) => f.path).sort(), ['direct/lead/004.png', 'direct/lead/009.png']);
  // a story never names a frame outside the run
  const out = JSON.parse(JSON.stringify(stories));
  out[0].line.find((x) => x.kind === 'handover').sent.frame.file = '../../etc/passwd.png';
  fs.writeFileSync(path.join(run, 'job-check-result.json'), JSON.stringify({ schema: RESULT_SCHEMA, site: 'http://127.0.0.1:1', jobs: [], findings: [], stories: out }));
  assert.ok(!manifestOf(run).files.some((f) => f.path.includes('..')));
});
