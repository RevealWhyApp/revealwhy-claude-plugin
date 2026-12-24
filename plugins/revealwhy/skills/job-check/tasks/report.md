# Report, the findings register, issues, and the recheck after a fix

## The report

- **Per job, one line:** the verdict for each route walked, the number of actions (the driver's `step`) and the main obstacle. Where visitors came out differently, say so with the count and the step where their ways parted. Never give an averaged score.
- **Role scores:** one line per role. Its score is its **weakest critical job** (`critical: true`) by the menus route: done > done with a struggle > reached the send step > not done. A critical job that could not be told makes the score "not known". Name the job. Never average.
- **Lead with the outcome, where it broke and why.** For a saved check give each problem its Watch explanation link from the result (a captioned summary of captured evidence, not original footage). Open a pasted issue link with `journey_episode`.

## Findings: evidence, not opinion

A blind visitor can be wrong. Each finding states what was observed, the screenshot, and the **exact words on the screen**, quoted: "The Share button opened 'Share results with viewers' (014.png)", not "sharing is confusing". No screenshot, no finding.

**Evidence strength** (these exact words; sort findings of one severity by it):
- `measured`: a number against a threshold (a contrast ratio, a target size, a time in ms, a status code in `serverSaid`);
- `accessibility_tree`: read from the page's structure (the answer's `controls`, a missing name, a disabled control);
- `before_after`: the difference between the screens before and after one action;
- `visual`: judged from a screenshot alone.

The first three are recorded facts; `visual`, and any "could not find it" or "misread it", is a judgment. The tag describes the finding. Whether a not done needs a second walk is decided by `result` from the log (`SKILL.md`), not by this tag.

**Severity**, worst first: **blocks the job**; **hidden way** (a wrong door, a dead end, a locked step with no way to ask); **misread**; **extra steps**; **minor** (a remark about something on the screen that stopped nobody: it blocks nothing and changes no verdict).

**A covered press is a finding.** An action-log line with result "covered" is a finding of kind `covered_action` citing that line; copy the line's `coveredBy` ({kind: consent, chat or other, control, words}) into it.

**A slow answer is a finding** of kind `slow_response`, strength `measured`: only when the press's log line has `waited.beyond` above 0 (seconds longer than the 2 s people expect; `patience.json` holds the same numbers under `waits`), never from how it felt or from `ms`, which includes the driver's own checks. Words on a control or a message that do not say what it does or what to do next are kind `unclear_words`, usually `minor`.

**A fresh verifier before anything is filed.** Start one more helper (a general-purpose agent with only Read; no code, no job list, no visitor report) with the drafted findings, each with its quoted screen words, screenshot paths and cited log lines. It answers per finding, and only:
- **KEEP**: the screenshots and log lines show exactly this;
- **MINOR**: true, and about a concrete control or message on a screen of this journey that the picture shows, but it stopped nobody. Being common to many products is no reason to drop it;
- **GENERIC**: advice not tied to anything on a screen;
- **DUPLICATE** of F<n>: the same cause as another finding;
- **NOT SUPPORTED**: the screenshots or log lines don't show it.
Only KEEP findings go into `findings.md`, the summary and issues; a MINOR one is kept too, with severity `minor` and the words quoted from the screen. Tell the user how many were dropped and why. Without an Agent tool, check each one yourself and say so.

**The register, `findings.md`**, kept between runs:

```markdown
# Findings register (job-check)
| ID | Job | Finding | Severity | Strength | Status | First seen | Last seen | Evidence | Issue |
|----|-----|---------|----------|----------|--------|------------|-----------|----------|-------|
| F1 | J1 | Pressing "Share" opened "Share results with viewers"; the only "Copy link" appeared after "Add a source" (step 21) | blocks the job | before_after | open | 2026-12-05 | 2026-12-05 | .job-check/runs/2026-12-05/J1-menus/014.png, 021.png; actions.jsonl lines 14, 21 | |
```

On a later run update "Last seen" and each job's `last_check` in `jobs.yaml`. A finding stays open when a walk skips it or does not see it again; a visit, a workaround or a closed ticket does not close it. Put each driver's `ownIds.sha256` in the report, and list what the visitors created (their reports and each `writes.jsonl`) under "Left on the product".

## Separate registers (never mixed with job findings or verdicts)

- **Measured on screens the jobs passed through.** Each driver measures every new screen (read-only probes; `JC_MEASURE=off` turns them off). `stop` returns the counts and `measured-summary.json`: contrast, target size, unnamed controls, placeholder-as-label, focus visible, plural, ambiguous dates, placeholder copy, dead links with `JC_MEASURE_ROUTES=1`, and `save_far_from_changes` (the commit control was 2 screens or more below the last changed box). Group by kind with counts; give the value against its threshold, the rule, the element and its crop; a finding whose element the walk pressed (`onPath`) is "on the path of J3". A job can be done despite them.
- **Console errors and failed requests.** `stop` returns `problems` and writes `problems-summary.json`. Write them to `problems.md` (ID P1…, what, count, steps, first and last seen). Where one happened at a step a visitor struggled with, say so in that finding and tag it `measured`. One a visitor never noticed is not a job finding.
- **Optional visual review:** `JC_VISUAL_AUDIT=1` writes `visual-audit.jsonl` (sizes, counts, coordinates per step). Look at it only after the walk; its cues are review prompts, not findings.
- **Attention (connected only):** `node <this folder>/attention.mjs --screens <walk folder>`; on `ask: true` use `--yes` for screenshots under the same product, site and screenshot grant. Use `attention.json` only to support a finding that something was not seen. With RevealWhy's model running on this machine (`cd attention-service && python3 -m rwattn.service`), `JC_ATTENTION_PROVIDER=local JC_ATTENTION_URL=http://127.0.0.1:8090` scores each step's competing controls without sending anything anywhere; run it before `connect.mjs result`, which then puts `attention` on those steps.
- **Patience, load and forks (measured by the driver).** `connect.mjs result` applies each walk's `patience.json`: done past ease is saved as done with a struggle with the measured reason; a walk the driver ended (`gaveUp`) is not done at that step, with its reason (did not find, did not wait, lost patience). Quote a finding's `measured` sentence as it is. When two visitors of one journey came out differently, compare their `way` and name the step where they parted with that step's `candidates`.

## Issues and tickets (only when the user asks)

- **GitHub, local:** show each issue's text first (no secrets, personal data or test account). One issue per open finding with a screenshot and quoted words, via `gh issue create`: title `[job-check] J1: <the customer cannot …>`; body: the job and its done-when, what the newcomer did step by step, where it went wrong with the screen words quoted, the screenshot names, the likely code, and "Done when: re-running job-check for J1 gives done". Write the issue number into `findings.md`.
- **Connected:** `journey_notion` or `journey_github` without approve first; review each masked payload against the requested product and scope; after the owner's yes use the exact returned key and hash pairs in approve, five or fewer at a time. Show linked, queued and unconfirmed separately. Private images and video stay out of external services: use the protected journey link.

## Freeze the path, and the loop from a fix to a confirmed fix

Freeze every walk after the verifier, into `<out>/replays`:
```
node <this folder>/replay.mjs --freeze <that driver's JC_OUT> --line <the log line the verdict cites> \
  --job J1 --route menus --says "<the job>" --done-when "<done-when words>" --to <out>/replays [--blocked]
```
- A walk that read done: the spec replays its actions up to the cited line through this driver and passes when each step goes through and the done-when words appear.
- A walk that read not done: add `--blocked`, with `--line` the step it stopped at. The spec replays the path, takes the stop step again and compares it with the walk's own log line.
- Run them: `npx playwright test -c <out>/replays` from the Playwright folder (pass the account by `JC_ACCOUNT_ENV`, `JC_ACCOUNT` or `JC_SECRET_FILE`; a walk that acted replays only with `JC_REPLAY_ACT=1`).

**After a fix:** run the blocked spec first. "STILL THERE" (the spec fails, in seconds): the finding stays open and no walk is needed. The spec passes (`recheck.json` says `changed`): start ONE fresh blind visitor on the same journey, route and device; its recorded done confirms the fix. "CANNOT REPLAY": walk the journey again blind. A passing done spec or a closed ticket alone confirms nothing; only the recheck of a fix repeats the failed way, every other walk finds its own.

Compare runs only for the same role, device, route, executor and unchanged criteria. Mark a finding fixed in `findings.md` only after that confirming walk; the local mark is a report, and the reviewer decides in the app.
