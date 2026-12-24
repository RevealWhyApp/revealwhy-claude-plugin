import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { PEOPLE, nextPerson, personFor, personOf } from './people.mjs';

const at = (f) => fileURLToPath(new URL(f, import.meta.url));
test('the visitors of one journey are different people, and the first is the same person in every run', () => {
  for (const j of ['J1', 'handbook-phone', 'HD1n']) {
    assert.equal(new Set([1, 2, 3, 4, 5].map((n) => personFor(j, n).id)).size, PEOPLE.length);
    assert.equal(personFor(j).id, personFor(j, 1).id);
    assert.notEqual(nextPerson(j, [personFor(j).id]).id, personFor(j).id);
  }
  assert.equal(personOf('nobody'), null);
  const said = JSON.parse(execFileSync(process.execPath, [at('./people.mjs'), '--journey', 'J1', '--visitor', '2'], { encoding: 'utf8' }));
  assert.deepEqual(said, { JC_PERSON: personFor('J1', 2).id, line: personFor('J1', 2).line });
});
test('a person is one line about how they go about things: no hint of the way, of patience or of another visitor', () => {
  for (const p of PEOPLE) {
    assert.ok(!p.line.includes('\n') && p.line.length <= 180, p.id);
    assert.doesNotMatch(p.line, /menu|scroll|search|settings|sign|other visitor|another visitor|give up|patien|\bpage\b|\bclick/i, p.id);
  }
});
test('the visitor prompt carries the line, and the second visitor is started as someone else', () => {
  const run = fs.readFileSync(at('../tasks/run.md'), 'utf8');
  assert.match(run, /visitor\/people\.mjs --journey/);
  assert.match(run, /JC_PERSON/);
  assert.match(run, /Who you are: <who, in plain words>\. <the person's line>/);
});
