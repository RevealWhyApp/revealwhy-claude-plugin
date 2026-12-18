// Local, schema-only memory. Never store sample values, DOM text or sign-in data.
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const digest = (value) =>
  createHash("sha256").update(JSON.stringify(value)).digest("hex");
const family = (key) => {
  const name = key.replace(/([a-z])([A-Z])/g, "$1_$2").toLowerCase();
  if (
    /email|auth|token|password|session|secret|cookie|key|phone|address|url|slug|name|time|date|^__|prototype|constructor/.test(
      name,
    )
  )
    return;
  if (/(^|_)(id|uuid|guid|ref|reference|number)$/.test(name)) return "identity";
  if (/(^|_)(revision|version|edition)$/.test(name)) return "version";
  if (/(^|_)(text|body|message|answer|content|label|title)$/.test(name))
    return "content";
};
function fields(row) {
  const result = new Map();
  function visit(value, path) {
    if (
      !value ||
      typeof value !== "object" ||
      Array.isArray(value) ||
      path.length > 4
    )
      return;
    for (const [key, v] of Object.entries(value)) {
      if (
        !/^[a-zA-Z][a-zA-Z_]{0,47}$/.test(key) ||
        /auth|password|secret|cookie|token|session|credential|prototype|constructor/i.test(
          key,
        )
      )
        continue;
      const keys = [...path, key];
      if (v && typeof v === "object") {
        visit(v, keys);
        continue;
      }
      const kind = family(key);
      if (
        !kind ||
        !((typeof v === "string" && v.trim()) || Number.isSafeInteger(v))
      )
        continue;
      // Only a fingerprint of a schema path leaves this routine.
      result.set(digest(keys), { kind, value: String(v) });
    }
  }
  visit(row, []);
  return result;
}
function scopeId(scope) {
  const keys = [
    "product",
    "site",
    "journey",
    "edge",
    "route",
    "fromRole",
    "toRole",
    "device",
    "source",
    "actor",
    "criterion",
  ];
  if (
    keys.some((k) => typeof scope[k] !== "string" || !scope[k].trim()) ||
    new URL(scope.site).origin !== scope.site
  )
    throw Error("Provide the full route scope");
  return digest(keys.map((k) => scope[k]));
}
function learn(pairs) {
  if (pairs.length < 2) return [];
  const samples = pairs.map(({ sent, received }) => [
    fields(sent),
    fields(received),
  ]);
  const candidates = [];
  for (const [a, { kind }] of samples[0][0]) {
    const values = samples.map(([left]) => left.get(a)?.value);
    if (values.includes(undefined) || new Set(values).size !== values.length)
      continue;
    for (const [b, r] of samples[0][1]) {
      if (
        kind === r.kind &&
        samples.every(([, right], i) => right.get(b)?.value === values[i])
      )
        candidates.push({ a, b, kind });
    }
  }
  // Reject ambiguous aliases in either direction, including coincident IDs.
  return candidates.filter(
    (c) => candidates.filter((o) => o.a === c.a || o.b === c.b).length === 1,
  );
}
export function signalMemory(directory, scope) {
  const key = scopeId(scope);
  const file = join(directory, key + ".json");
  const read = () => {
    try {
      const data = JSON.parse(readFileSync(file, "utf8"));
      if (
        data.schema !== 1 ||
        data.scope !== key ||
        !data.rules.some((x) => x.kind === "identity")
      )
        throw Error("Invalid memory");
      return data;
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
    }
  };
  return {
    train(pairs) {
      if (read())
        throw Error(
          "Frozen rules. Review drift before creating a new baseline",
        );
      const rules = learn(pairs);
      if (!rules.some((r) => r.kind === "identity"))
        return { state: "unknown", reason: "No distinct identity" };
      mkdirSync(directory, { recursive: true, mode: 0o700 });
      writeFileSync(file, JSON.stringify({ schema: 1, scope: key, rules }), {
        flag: "wx",
        mode: 0o600,
      });
      return { state: "learned", fields: rules.map((r) => r.kind) };
    },
    exportRules() { return read()?.rules; },
    ...comparisonTools(read),
  };
}

// A connected observer can use the same matcher in memory, without copying
// another machine's key, raw samples or file paths.
export function comparisonTools(read) {
  return {
    // Attach to an edge before the walk. Values stay in RAM until the private
    // recorder aliases them. A missing field stays absent on that side.
    bind() {
      const data = read();
      if (!data) throw Error("No baseline");
      const carry = data.rules.map(
        ({ kind }, i) => "learned_" + kind + "_" + i,
      );
      function sample(side, row) {
        const values = fields(row);
        return Object.fromEntries(
          data.rules.flatMap((rule, i) => {
            const item = values.get(rule[side]);
            return item ? [[carry[i], item.value]] : [];
          }),
        );
      }
      return {
        carry: [...carry],
        departure: (row) => sample("a", row),
        arrival: (row) => sample("b", row),
      };
    },
    compare(sent, received) {
      const data = read();
      if (!data) return { state: "unknown", reason: "No baseline" };
      const left = fields(sent),
        right = fields(received);
      const comparisons = data.rules.map(({ a, b, kind }, i) => {
        const x = left.get(a),
          y = right.get(b);
        return {
          field: kind + "_" + i,
          result:
            !x || !y ? "missing" : x.value === y.value ? "same" : "changed",
        };
      });
      const has = (result) => comparisons.some((x) => x.result === result);
      return {
        state: has("changed")
          ? "conflict"
          : has("missing")
            ? "unknown"
            : "consistent",
        comparisons,
      };
    },
  };
}

// Candidate locations for the next walk, never verdicts. Only page vocabulary
// present in the job is returned. Persist fingerprints instead of visitor copy.
export function discoverCues(goal, surfaces) {
  const tokens = (s) => [
    ...new Set(
      (s.toLowerCase().match(/[a-z]{4,}/g) ?? []).map((w) =>
        w.replace(/s$/, ""),
      ),
    ),
  ];
  const ignore = new Set(
    "this that them when with after their have from same they original intended test your another open page then into sent show selected chosen".split(
      " ",
    ),
  );
  const terms = tokens(goal).filter((w) => !ignore.has(w));
  return surfaces.flatMap(({ label, text }) => {
    const found = new Set(tokens(text));
    const hits = terms.filter((t) => found.has(t));
    return hits.length ? [{ surface: label, terms: hits }] : [];
  });
}

// Learn candidate UI anchors across captures. A match locates a control, never
// proves a user noticed it or that a transfer occurred.
export function landmarks(snapshot, goal) {
  const found = new Map();
  function visit(node) {
    if (!node || typeof node !== "object") return;
    if (node.attributes && node.tagName) {
      for (const field of ["data-testid", "aria-label", "name"]) {
        const label = node.attributes[field];
        if (typeof label !== "string" || label.length > 90 || !label.trim())
          continue;
        const hits = discoverCues(goal, [{ text: label, surface: "ui" }])[0];
        if (!hits) continue;
        const key = digest([node.tagName, field, label]);
        found.set(key, { key, field, terms: hits.terms });
      }
    }
    for (const child of Object.values(node))
      if (child && typeof child === "object") visit(child);
  }
  visit(snapshot);
  return [...found.values()];
}
export function recallLandmarks(directory, scope, snapshot, goal) {
  const path = join(directory, scopeId(scope) + ".ui.json");
  const current = landmarks(snapshot, goal);
  let prior;
  try {
    prior = JSON.parse(readFileSync(path, "utf8"));
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
  if (!prior && current.length) {
    mkdirSync(directory, { recursive: true, mode: 0o700 });
    writeFileSync(path, JSON.stringify(current.map((c) => c.key)), {
      mode: 0o600,
      flag: "wx",
    });
  }
  return current.map(({ key, field, terms }) => ({
    key,
    field,
    terms,
    seenBefore: prior?.includes(key) ?? false,
  }));
}

// Compare outcomes of the same visible action on different screens. Use
// redacted goal vocabulary as hints. Never use label similarity to pass a step.
export function actionAmbiguity(actions) {
  const groups = new Map();
  for (const a of actions) {
    if (!a.label?.trim() || !a.context || !a.result || a.blocked) continue;
    const label = a.label.toLowerCase().trim().replace(/\s+/g, " ");
    const rows = groups.get(label) ?? [];
    rows.push(a);
    groups.set(label, rows);
  }
  return [...groups.values()].flatMap((rows) => {
    const contexts = new Set(rows.map((r) => r.context));
    const results = new Set(rows.map((r) => r.result));
    if (contexts.size < 2 || results.size < 2) return [];
    return [
      {
        signal: "same_action_different_outcomes",
        surfaces: contexts.size,
        outcomes: results.size,
      },
    ];
  });
}

// Optional post-processing for an approved recording. Save only schema
// fingerprints in the local memory. Return counts to the walk log.
export async function inspectRecording(directory, scope, file) {
  const { gunzipSync } = await import("node:zlib");
  const snapshot = JSON.parse(
    gunzipSync(readFileSync(file), { maxOutputLength: 64 * 1024 * 1024 }),
  );
  if (
    !Array.isArray(snapshot.frames) ||
    !snapshot.frames.some((e) => e.type === 2)
  )
    throw Error("Missing recording");
  for (const frame of snapshot.frames)
    if (frame.type === 4 && new URL(frame.data.href).origin !== scope.site)
      throw Error("A different origin needs its own memory");
  const hints = recallLandmarks(directory, scope, snapshot, scope.criterion);
  return {
    candidates: hints.length,
    recognized: hints.filter((h) => h.seenBefore).length,
  };
}
