// Optional categorical observations in a reviewed summary. No raw action text or identifiers.
const fields = (row, keys) =>
  row && typeof row === 'object' && !Array.isArray(row) && Object.keys(row).every((key) => keys.includes(key));
const integer = (n, min, max) => Number.isInteger(n) && n >= min && n <= max;
function validStage(s) {
  return (
    fields(s, ['stage', 'actor', 'surface', 'result', 'clicks']) &&
    ['find', 'understand', 'act', 'verify'].includes(s.stage) &&
    ['simulated', 'agent'].includes(s.actor) &&
    ['screen', 'tool', 'api'].includes(s.surface) &&
    ['passed', 'struggled', 'blocked', 'unknown'].includes(s.result) &&
    (s.surface === 'screen'
      ? s.clicks === undefined || integer(s.clicks, 0, 10000)
      : s.actor === 'agent' && s.clicks === undefined)
  );
}
export function validActorChecks(rows) {
  return (
    Array.isArray(rows) &&
    rows.length <= 30 &&
    rows.every(
      (r) =>
        fields(r, ['attempt', 'device', 'route', 'stages']) &&
        integer(r.attempt, 1, 100) &&
        ['phone', 'computer', 'tablet', 'unknown'].includes(r.device) &&
        ['screen', 'assistant', 'help', 'api', 'tool'].includes(r.route) &&
        Array.isArray(r.stages) &&
        r.stages.length > 0 &&
        r.stages.length <= 4 &&
        r.stages.every(validStage) &&
        new Set(r.stages.map((s) => s.stage)).size === r.stages.length,
    ) &&
    new Set(rows.map((r) => r.attempt)).size === rows.length
  );
}
