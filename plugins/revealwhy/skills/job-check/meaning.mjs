// Local, conservative review signals. Never store page text or treat a missing signal as proof.
const clean = s => String(s ?? '').slice(0, 80000).toLowerCase().replace(/[’‘]/g, "'").replace(/\s+/g,' ').trim();
const terms = s => new Set(clean(s).match(/[a-z]{4,}/g)?.map(w => w.replace(/ies$/, 'y').replace(/s$/, '')) ?? []);
export const conflicts = {
  action_purpose: {
    title: 'Share appears to open a different task',
    impact: 'Someone may share progress or access when they meant to invite respondents.',
    change: 'Name the object and recipient on each action. Check the destination before sending.',
  },
  source_denial: {
    title: 'The answer denies guidance shown by the source',
    impact: 'Someone following the answer may ignore advice published on the same page.',
    change: 'Compare the answer with the cited source. Check the actual advice as well as the source name.',
  },
  record_decline: {
    title: 'A record claim appears next to a lower count',
    impact: 'A reader may interpret a decline as growth.',
    change: 'Check the metric, date range and comparison. Use a neutral headline for an incomplete period.',
  },
};

// Compare an answer with an earlier observed source for this page. Require topical overlap,
// a concrete recommendation, an explicit denial and attribution. A citation alone says nothing.
export function compareMeaning(source, answer) {
  const prior = clean(String(source ?? '').replace(/\n+/g, '. ')), now = clean(answer);
  const hits = [];
  const denial = now.match(/(?:partner|board|provider|publisher|source|authority|organisation|organization)(?:'s)? (?:has|provides|offers|gives|shows|lists) no ([a-z -]{3,65}?) (?:advice|guidance|information|recommendations?|instructions?|policy|data|rules?)\b/);
  const indirect = now.match(/\b(?:our records|we) (?:hold|have|contain|show) no (?:advice|guidance|information|recommendations?) from (?:the )?[a-z -]{0,50}(?:partner|board|provider|publisher|source|authority) (?:on|about|for) ([a-z -]{3,65}?)(?= or | and |[.,!?]|$)/);
  const attributed = now.match(/\b(?:partner|board|provider|publisher|source|authority)(?: on this page)? (?:has|offers|provides) no (?:recorded |published )?(?:guidance|recommendations?|information|advice) (?:on|about|for) ([a-z -]{3,65}?)(?= or | and |[.,!?]|$)/);
  const statement = denial ?? indirect ?? attributed;
  if (statement && !prior.includes(statement[0]) && /\b(?:official content|supplied by|published by|provided by|official guidance)\b/.test(prior)
      && /\b(?:sources?|official)\b/.test(now)) {
    const topic = [...terms(statement[1])].filter(w => !['specific','direct','official','available','clear','schedule','timetable','detail'].includes(w));
    const matches = prior.split(/[.!?]/).some((sentence,i,all) => {
      const excerpt = sentence + '. ' + (all[i+1] ?? '');
      const words = terms(excerpt);
      return excerpt.length < 500 && topic.length >= 2 && topic.every(w => words.has(w))
        && /\b(?:should|must|recommended|at least|ahead|in advance|required|before)\b/.test(excerpt)
        && !/\b(?:no|never|not|cannot)\b/.test(excerpt);
    });
    if (matches) hits.push('source_denial');
  }
  const record = now.match(/\bbest (month|week|year) (?:on [^.!?]{1,60} )?so far\s*[.!]?\s*last \1\s*:\s*(\d+)\s+[a-z]+[.]?\s+(\d+)(?![\d.,%])/);
  if (record && Number(record[3]) < Number(record[2])) hits.push('record_decline');
  return hits;
}

const attributedSource = /\b(?:official content|provided by|supplied by|published by|official guidance)\b/;
export function meaningMonitor() {
  const pages = new Map();
  let previous;
  return (key, step, text, dialog='') => {
    const changed = previous?.key===key && previous.step===step-1 && !previous.dialog && actionPurpose(previous.text,dialog);
    previous={key,step,text:String(text??'').slice(0,80000),dialog:!!dialog};
    const prior = pages.get(key);
    const hits = compareMeaning(prior?.text, text);
    const content = String(text ?? '').slice(0,80000);
    const hasSource = prior && attributedSource.test(clean(prior.text));
    if (!prior || (!hasSource && attributedSource.test(clean(content)))) {
      pages.set(key, {step, text:content});
      if (pages.size > 12) pages.delete(pages.keys().next().value);
    } else if (hasSource && step === prior.step + 1 && !hits.length &&
        !attributedSource.test(clean(content)) && /\b(?:ahead|must|in advance|required|recommended)\b/.test(clean(content))) {
      // A phone scroll may put the advice just below the publisher. Keep both references.
      pages.set(key, {...prior, continued:step, text:(prior.text+'\n'+content).slice(0,80000)});
    }
    return (changed ? [{kind:'action_purpose', from:step-1}] : []).concat(hits.map(kind => kind === 'record_decline' ? {kind,from:step} :
      {kind,from:prior.step,...(prior.continued ? {continued:prior.continued} : {})}));
  };
}

// Compare an explicit local promise to a newly opened dialog. An apparent
// purpose change is an investigation cue, never sufficient to fail the route.
export function actionPurpose(before, dialog) {
  const prior=clean(before), after=clean(dialog);
  if (!prior || !after || prior.includes(after)) return false;
  const purposes=[
    /\b(?:survey link|respondent link|participant link|survey invitation|qr code|questionnaire link)\b/,
    /\b(?:fieldwork progress|collection progress|response counts?|progress dashboard|completion statistics)\b/,
    /\b(?:workspace access|team membership|project access|editor permissions)\b/,
  ];
  const intent=s=>purposes.map((re,i)=>re.test(s)?i:-1).filter(i=>i>=0);
  const a=intent(prior),b=intent(after);
  return a.length===1 && b.length===1 && a[0]!==b[0] &&
    /\bshare\b/.test(prior) && /\bshare\b/.test(after) &&
    /\b(?:invite people|public link|send invite|grant access)\b/.test(after);
}
