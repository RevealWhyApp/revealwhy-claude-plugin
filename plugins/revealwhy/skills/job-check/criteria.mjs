// Suggestions are derived from intent, never from test results. No target URLs or actions.
export function criteria(steps) {
  const text = steps
    .flatMap((s) => [s.goal, ...s.success, s.requires])
    .filter(Boolean)
    .join(' ')
    .toLowerCase();
  const matches = [];
  if (
    /\b(source|citation|attribution|cite[ds]?)\b/.test(text) &&
    /\b(official|publisher|published|partner|assistant|answer)\b/.test(text)
  )
    matches.push('publication');
  if (
    /\b(survey|questionnaire|respondent|poll)\b/.test(text) &&
    /\b(submit|complete|responses?|receipt|collecting)\b/.test(text)
  )
    matches.push('collection');
  if (
    /\b(permission|access|restricted|view.only|read.only|share[ds]?)\b/.test(text) &&
    /\b(report|dashboard|document|file|folder|colleague|organization|organisation)\b/.test(text)
  )
    matches.push('sharing');
  if (!matches.length && /\b(reply|replies|message|conversation|thread)\b/.test(text)) matches.push('conversation');
  if (!matches.length && /\b(option|choice|selection|proposal)\b/.test(text)) matches.push('selection');
  const kind = matches.length === 1 ? matches[0] : 'review';
  const [setup, expect, control] = {
    publication: [
      'Prepare a private draft with a unique fact and a named publisher.',
      'Find the new fact and the correct publisher in the answer. Follow its source.',
      'Check before publication and after withdrawal. The fact must disappear.',
    ],
    collection: [
      'Prepare a disposable study with a unique answer and two collection links.',
      'Match the participant receipt to the answer, study and link in the editor’s view.',
      'Try a paused link and check that another study has no matching answer.',
    ],
    sharing: [
      'Prepare a private report, a colleague and a reader without access.',
      'The right colleague can read the same report and cannot edit it.',
      'Check denial before sharing, for the other reader and after revocation.',
    ],
    conversation: [
      'Start an empty conversation and a second one with the same title.',
      'Match the new reply to the recipient and original thread on screen.',
      'The second conversation must stay empty. Opening a direct link counts separately.',
    ],
    selection: [
      'Prepare a fresh record with two distinct options.',
      'Match the choice and the next available action on the same record.',
      'Confirm that the other option was not chosen.',
    ],
    review: [
      'Confirm a disposable starting state.',
      'Specify a visible change on the original record.',
      'Choose a similar record that must remain unchanged.',
    ],
  }[kind];
  const clicks = text.match(/(?:at most|within|no more than) (\d+|one|two|three) clicks?\b/);
  const limit = clicks ? ({ one: 1, two: 2, three: 3 }[clicks[1]] ?? Number(clicks[1])) : null;
  return { kind, setup, expect, control, limit, unaided: /without hints|unaided|unassisted/.test(text) };
}
