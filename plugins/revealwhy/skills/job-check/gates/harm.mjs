/**
 * Lane 9 (fewer gates). Which of the four harms a stop of ours prevented. The owner's rule: a restriction must name
 * the harm it prevents to someone outside the test; a stop that prevents none is listed as 'none' and is a candidate
 * for removal, never a product finding.
 *
 *   money   moving real money
 *   person  reaching a real person who is not a tester
 *   data    destroying or changing data the walk did not create
 *   secret  exposing an account's secret, or acting as another account
 *
 * The driver's refusal sentences are the input. The order of the rules matters: the first that matches wins.
 */
export const HARMS = ['money', 'person', 'data', 'secret'];
export const HARM_SAYS = {
  money: 'it would move real money',
  person: 'it would reach a real person who is not a tester',
  data: 'it would destroy or change data this walk did not create',
  secret: "it would expose an account's secret",
  none: 'our own limit, not one of the four harms',
};
// our own limits and the look mode prevent none of the four: they are said as such
const NONE = /^look only|judged as look only|\bcap\b|could not be read|never sent in act mode|method override/i;
const RULES = [
  ['secret', /cannot be typed|test account would leave|password|sign-in code|api key|token|credential|secret|acting as another account|impersonat|the account (leav|would leave)|account's (sign-in|identity)|change of the account|person's account|sign-in service|identity|session that is not ours|another account/i],
  ['money', /\bpay|payment|money|\bcard\b|billing|checkout|purchase|\bcharge|subscription|\bplan\b|\bprice|processor|refund|invoice|upgrade/i],
  ['data', /delete|did not make|did not create|not one this walk created|stays untouched|destroy|remov|archiv|transfer of ownership|overwrite|upsert|already there|record this run/i],
  ['person', /\bsend|\bsent\b|recipient|real (people|mail|person|send)|not a test address|broadcast|invit|mention|webhook|callback|outside the product|sales|demo request|publish|public/i],
];
/** The harm a refusal sentence names: 'money' | 'person' | 'data' | 'secret' | 'none'. */
export function harmOf(why) {
  const text = String(why ?? '');
  if (!text || NONE.test(text)) return 'none';
  for (const [harm, re] of RULES) if (re.test(text)) return harm;
  return 'none';
}
/** One sentence for the owner: what was stopped and which harm that prevented. */
export const harmSentence = (why) => `Stopped by RevealWhy: ${String(why ?? '').replace(/[.\s]+$/, '')}. Why: ${HARM_SAYS[harmOf(why)]}.`;
