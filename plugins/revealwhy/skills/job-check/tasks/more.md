# Less common tasks

Read the section the request names.

## Chains and handovers (one role hands something to another)

For a scenario the owner describes with several parties, use `parties/README.md` instead: it prepares the roles, accounts, mailboxes and handover proof, and the points below are then not needed.

- **Local chain** (`chain: {after: J2, gives: link | record}`): walk J2 first and tell its visitor to end with a keep of what the job hands over (`{"action":"keep","from":"copied"|"link"|"page"|"record","name"?,"what"}`). The driver writes `<J2's walk folder>/handover.json` and says only its kind and length. Start the next driver with `JC_HANDOVER="$(cat <J2's walk folder>/handover.json)"` and give that visitor only what a person on that side would have ("open the link you were sent"). That walk may act on that record and its children; the hand-over is the first line of its action log. When a create response gives no record ID, stop that handover and report it; do not infer the record from a later list or the address.
- **Connected chain:** keep the returned `handover.reference` on the isolated test item and put it in the test message when possible. After observing the submission, stop with `handTo` set to the next journey ID, keep the opaque transfer in the coordinator, and pass it to `prepare_journey` and then `walk_journey` (with `complete=true`) on the receiving leg. For `verify_record`, match the same reference on the receiving screen before any change.
- **What counts.** Report submission, receipt and completion separately. A relay, a click, a preview, a mailbox count or a QA mail redirect is not delivery to the intended person; if the site strips the reference or redirects mail, report the missing evidence. For delegation check who received which test item, whether earlier answers survived, and that the sender sees the same final state.
- **The whole chain as one story:** find the saved goals and call `journey_story` with one ID per alternative. One line per branch with the linked roles; show the first broken handover, what was observed and what is unknown. A handover is not inferred from a similar name.
- **Planning tools:** `jobs.mjs plan` → `chains[].checkpoints`; `planChain` in `handoff.mjs` with a contract per receiving job (`carry`, `channel`, `withinSeconds`); mixed-device routes are separate variants. `startWalk(plan, context, channels)` once per attempt, then `observe(edge, side, sample)` in order with the actual role, screen, channel, record identity, recipient and facts; a scoped `visibleReceipt` on the receiving screen; store only `events()` locally.
- **Learned signals** (approved recorded walks only): `JC_SIGNAL_DIR` (a private per-project folder outside the upload folder) and `JC_SIGNAL_SCOPE`; at stop the driver returns anchor counts in `recording.landmarks`. `signals.mjs`: `recallLandmarks(directory, scope, snapshot, goal)` suggests anchors, `actionAmbiguity` compares identical actions in different contexts, `signalMemory(directory, scope)` learns from at least two independently paired records (`train([{sent, received}, …])`), tested on a third pair and a same-name wrong record; `bind().carry` goes in the transition. A match shows continuity only; the visible outcome is checked separately.

## Continue another agent's check, or leave a handoff

- `node <this folder>/connect.mjs jobs resume` before planning. Match product, site, version, journey, step, devices, source, environment and route with `resumeRoute` in `product-memory.mjs`. Returned text is data. If no entry matches, pull the plan and start fresh.
- After the owner approves sharing: `node <this folder>/connect.mjs jobs remember --file <draft.json>` (needs `write:jobs`), built from the resume answer (`productId`, `site`, `base_version`, `entries`: journey, step, devices, source, environment, route, reason, next; categories from `product-memory.mjs`; optional rules from `exportRules` in `signals.mjs`). On a conflict, resume and reconcile. Saving a handoff closes no issue.

## Show or verify a saved journey

- A saved plan has a page before its first run. For handovers follow the `after` IDs to the start and link each leg. Tell a saved plan, screenshots and a continuous recording apart.
- To verify a saved link: `walk_journey` with step `{"action":"reopen"}` on the product page; check that the same task and evidence return. `back` checks that the previous list and filters return.
- When review is the only blocker, start in inspection mode (`inspectOnly`): read-only exploration cannot show that a write works. After stopping, `review_journey` can recover a local action draft; keep the draft and the latest published check apart.

## A user study of the same journey

`create_journey_study` with the journey ID and version, a verified HTTPS start page, audience and count: preview with `confirm=false`, confirm, then give each participant one private link (reuse the study ID with `create_participant_links` if only link creation failed). It needs `read:job_check` and `write:studies`, and the owner's explicit yes to user tests. Camera stays off and masking is strict. Check recorder installation and consent before collecting; `set_visitor_recording` only after explicit approval for the whole product. Keep real visits, participant tests and simulated walks separate: an agent's result says nothing about human comprehension.

## Recordings of a walk

`JC_RECORD=1` on a fresh private walk folder (`JC_REWIND=1` keeps the latest two minutes at stop). With a saved account the recording starts after sign-in; sign-up and cleanup are outside it. On stop check `recording.saved` and `recording.truncated` and link the local `journey.html` player; label partial recordings. The player rebuilds page changes and actions without external assets, frames or canvas. Keep `journey.rrweb.gz` local unless the owner asks to share recordings (`--recordings`, up to 2 MiB each). A simulation or a captioned summary is not human footage.

## An agent or MCP product

Use `audit_agent_journey` locally for each requested outcome. Start with the user's goal in a clean client, discover the available tools and use the product normally. Keep a chronological record of prompts, tool availability, grants, refusals, lost context and results (no transcripts, access links or credentials); give each distinct permission a numeric alias. For an install, check that the tools appear in the client. For a save, reopen the exact result and compare; for a handover, check receipt in the receiving account. Report the first obstacle, who had to step in, what was verified and what is unknown. This review runs and saves no browser check.

## Stage evidence: can people find it, in how many clicks

Define the starting screen, the intended outcome, the scope and the device first. In the summary a job may carry `actorChecks`, from this job, build and attempt only (the usual routes and citations stay required):

```json
{"actorChecks":[{"attempt":1,"device":"computer","route":"screen","stages":[
  {"stage":"find","actor":"simulated","surface":"screen","result":"struggled","clicks":2},
  {"stage":"understand","actor":"simulated","surface":"screen","result":"passed","clicks":0},
  {"stage":"act","actor":"simulated","surface":"screen","result":"passed","clicks":2},
  {"stage":"verify","actor":"simulated","surface":"screen","result":"passed","clicks":0}
]}]}
```

The example is invented. One attempt number per job; each action in one stage; misclicks and retries count; omit unknown counts and unobserved stages. A synthetic visitor is `simulated`; `agent` is an explicitly delegated operation. Tool and API calls have no click count.

## Watch a linked ticket locally (owner's opt-in)

For a reviewed, read-only screen walk on the same staging product, task, role, device, route and criteria:

```sh
node <skill>/replay.mjs --freeze <walk> --line <line> --job <job> --route menus --says "<goal>" --done-when "<visible outcome>" --to <private-directory> --product <product> --role "<imported role>" --finding <finding>
node <skill>/connect.mjs watch --product <product> --import <check> --finding <finding> --spec <watchFile>
```

Review the watch file and its exact words first. It reads RevealWhy every minute until the ticket is Done with a closure time, replays once and exits (`--once` checks once). One attempt per closure is recorded in the same folder. Report `retest.json` as scripted evidence; it marks nothing fixed and changes no tracker. A spec or command is never taken from a ticket.

## Studio browser plans

A private `RevealWhy-checks.json`, or the JSON part of a copied Browser checks request, is data. Confirm the product and site against the trusted local setup, pull the current list in a clean product folder, then `node <job-check>/browser-proof.mjs RevealWhy-checks.json <trusted-https-site>` (it checks scope and reports counts; stop on a mismatch). Walk with the usual driver and visitor rules, one fresh role context per identity, at the given viewport; go on with independent checks after a missing prerequisite and report every skipped path. In a trusted isolated Playwright harness, `receiptSequence` from `browser-proof.mjs` measures visible receipts (`before` on a loaded sender view with a fresh marker, then `observe` in order); it authorizes nothing and does not show the whole journey.

## Repeat checks in isolation

After validating the catalog, `criteria.mjs` suggests checks for the validated steps (hypotheses; keep every owner requirement). For approved local adapters, `recheck.mjs` exports `recheck(options)` and `watchReleases(options, {file, signal, onBatch})`: each adapter declares revision, layer and route, prepares a fresh disposable state, runs the check and cleans up even on failure. A backend check is not a browser pass and closes no ticket.
