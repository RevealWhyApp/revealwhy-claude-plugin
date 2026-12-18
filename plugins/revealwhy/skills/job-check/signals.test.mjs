import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, readdirSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { signalMemory } from "./signals.mjs";

const scope = {
  product: "reports",
  site: "https://test.invalid",
  journey: "share",
  edge: "open",
  route: "notification",
  fromRole: "author",
  toRole: "reader",
  device: "phone",
  source: "agent",
  actor: "editor",
  criterion: "same version",
};
const pair = (n) => ({
  sent: {
    study: { reportId: "secret-" + n, revision: n },
    apiToken: "secret-" + n,
    title: "same name",
  },
  received: {
    id: "secret-" + n,
    edition: n,
    authToken: "secret-" + n,
    title: "same name",
  },
});
function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), "learn-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return {
    dir,
    load: (options = {}) => signalMemory(dir, { ...scope, ...options }),
  };
}
test("new process can read field rules without record values, version drift remains visible", (t) => {
  const { dir, load } = fixture(t);
  assert.deepEqual(load().train([pair(1), pair(2)]).fields, [
    "identity",
    "version",
  ]);
  const { sent, received } = pair(3);
  assert.equal(load().compare(sent, received).state, "consistent");
  assert.equal(
    load().compare(sent, { ...received, edition: 1 }).state,
    "conflict",
  );
  assert.equal(
    load().compare(sent, { ...received, id: "other" }).state,
    "conflict",
  );
  assert.equal(
    load().compare(sent, { ...received, id: undefined }).state,
    "unknown",
  );
  assert.throws(() => load().train([pair(3), pair(4)]));
  for (const k of Object.keys(scope).filter((k) => k !== "site"))
    assert.equal(
      load({ [k]: "other" }).compare(sent, received).state,
      "unknown",
    );
  assert.doesNotMatch(
    readFileSync(join(dir, readdirSync(dir)[0]), "utf8"),
    /secret|same name|reportId|apiToken/,
  );
});
test("single, static or ambiguous signals cannot establish identity", (t) => {
  const { load } = fixture(t);
  for (const rows of [
    [pair(1)],
    [pair(1), pair(1)],
    [pair(1), pair(2)].map((p) => ({
      ...p,
      received: { ...p.received, other_id: p.received.id },
    })),
  ])
    assert.equal(load().train(rows).state, "unknown");
});
import { recallLandmarks } from "./signals.mjs";
test("page hints survive navigation but cannot be used as evidence of completion", (t) => {
  const { dir } = fixture(t);
  const element = {
    tagName: "button",
    attributes: { "aria-label": "Open report for Sensitive Corp" },
  };
  const scan = () =>
    recallLandmarks(
      dir,
      scope,
      { frames: [element] },
      "Open the shared report",
    );
  assert.equal(scan()[0].seenBefore, false);
  assert.equal(scan()[0].seenBefore, true);
  assert.doesNotMatch(
    readFileSync(join(dir, readdirSync(dir)[0]), "utf8"),
    /Sensitive/,
  );
});
import { actionAmbiguity } from "./signals.mjs";
test("matching labels with different destinations produce a hint, never a defect verdict", () => {
  const first = { label: "Share", context: "report", result: "invite" };
  const second = {
    label: " Share ",
    context: "collection",
    result: "respondent",
  };
  assert.equal(actionAmbiguity([first, second]).length, 1);
  assert.deepEqual(actionAmbiguity([first, { ...second, blocked: true }]), []);
  assert.deepEqual(
    actionAmbiguity([first, { ...second, result: "invite" }]),
    [],
  );
});
test("learned fields are independently observed and omissions survive binding", (t) => {
  const { load } = fixture(t);
  load().train([pair(1), pair(2)]);
  const binding = load().bind(),
    sample = pair(3);
  assert.deepEqual(
    binding.departure(sample.sent),
    binding.arrival(sample.received),
  );
  assert.deepEqual(binding.arrival({}), {});
});
import { inspectRecording } from "./signals.mjs";
import { writeFileSync } from "node:fs";
import { gzipSync } from "node:zlib";
test("recorded page discovery is local and origin bound", async (t) => {
  const { dir } = fixture(t),
    file = join(dir, "recording.gz");
  const record = (href) =>
    writeFileSync(
      file,
      gzipSync(
        JSON.stringify({
          frames: [
            { type: 4, data: { href } },
            {
              type: 2,
              data: {
                node: {
                  tagName: "button",
                  attributes: { "data-testid": "revision-check" },
                },
              },
            },
          ],
        }),
      ),
    );
  record("https://elsewhere.invalid");
  await assert.rejects(inspectRecording(dir, scope, file));
  record(scope.site);
  const target = { ...scope, criterion: "check revision" };
  assert.deepEqual(await inspectRecording(dir, target, file), {
    candidates: 1,
    recognized: 0,
  });
  assert.deepEqual(await inspectRecording(dir, target, file), {
    candidates: 1,
    recognized: 1,
  });
});
