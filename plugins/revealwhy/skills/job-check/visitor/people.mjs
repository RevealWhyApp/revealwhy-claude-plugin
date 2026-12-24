#!/usr/bin/env node
/**
 * job-check people: who the visitor is, within its role. Two visitors of one journey who are the same person repeat each
 * other: the same model on the same screens gives the same walk, and a second walk then confirms nothing. So each visitor
 * of a journey is a different plausible person. The line says how this person goes about things on any site. It never
 * says anything about this product, the way, or another visitor. The role, the goal, the device and the patience profile
 * stay the same for all of them.
 *
 *   node people.mjs --journey <id> [--visitor <n>]
 * prints {"JC_PERSON": "<id for the driver, which records it>", "line": "<one line for the visitor's prompt>"}. The first
 * visitor of a journey is the same person in every run, so runs can be compared; the next ones follow in order.
 */
import fs from 'node:fs';
import path from 'node:path';

export const PEOPLE = [
  { id: 'hurried_first_timer', line: 'You are in a hurry, fitting this in between two other things: you look at headings and buttons, and read a paragraph only when you must.' },
  { id: 'careful_reader', line: 'You take your time: you read what is on the screen before you press anything, and you like to be sure of what a button will do.' },
  { id: 'used_to_similar', line: 'You use another product of this kind at work, so you expect things to have the names and places you are used to there.' },
  { id: 'unsure_with_software', line: 'You are not at ease with new software: you go by plain words, and hesitate over anything that looks technical or hard to undo.' },
  { id: 'second_language', line: "The language on the screen is not your first language: short, common words are clear to you, idioms and jargon are not." },
];
/** The nth visitor (from 1) of a journey. */
export function personFor(journey, visitor = 1) {
  let h = 0;
  for (const c of String(journey ?? '')) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return PEOPLE[(h + Math.max(1, Math.floor(Number(visitor)) || 1) - 1) % PEOPLE.length];
}
/** Someone who has not walked this journey yet: the first in the journey's order whose id is not in `ids`. */
export function nextPerson(journey, ids = []) {
  for (let n = 1; n <= PEOPLE.length; n++) if (!ids.includes(personFor(journey, n).id)) return personFor(journey, n);
  return personFor(journey, ids.length + 1);
}
/** The person named by JC_PERSON, or null (none given, or a name this list does not have). */
export const personOf = (id) => PEOPLE.find((p) => p.id === String(id ?? '').trim()) ?? null;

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
  const p = personFor(one('--journey') ?? '', one('--visitor') ?? 1);
  console.log(JSON.stringify({ JC_PERSON: p.id, line: p.line }));
}
