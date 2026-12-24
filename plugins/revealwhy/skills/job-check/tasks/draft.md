# Draft, paste or discover journeys

A journey (a job) is: who (`role`), what they want in their words (`goal`), and `done_when`: 1 to 5 texts that appear on the screen **only after success** ("Link copied", "Invitation sent"), never a button's own label or words already there before. The driver watches for exactly these words, so a journey without them can be walked and described but not saved as done. Check them against a look-only walk.

In look mode a job that ends by saving, publishing or sending cannot be finished: its end is the last screen before that step, and its verdict is "reached the send step".

## A connected product

- Reuse first: `find_journeys` returns the active goals; put its link first when the owner asks to see a journey. With `discover:true` it gives the discovery steps: follow them even when the catalog is empty.
- For a new situation ("Can the hotel invite an advisor and see the reply on the same request?") use `plan_journey` to preview goals, roles, handovers and success criteria, show a compact role → goal → success review, and save with `import_jobs` after the owner confirms. Read back the saved journey IDs.
- Use the owner's intent and the visible, authorized UI. For each distinct responsibility give the situation, the wanted outcome, the evidence and the assumptions. Separate roles from personas; reuse existing roles and IDs; include alternatives, handovers and recovery. Plan a first visit and a return as two journeys when both matter, with `account_stage` on each leg.
- With read-only access keep drafts in chat. A proposal or a readiness check does not show that a journey works.
- **The stored list.** RevealWhy keeps one job list per product. `node <this folder>/connect.mjs jobs pull` writes it to `.job-check/jobs.json`. After the user's yes, offer once to keep the list in RevealWhy: `connect.mjs jobs push` (it checks the list first; on "the stored list moved on", pull, show what changed and ask before pushing again). Saving a new or edited journey needs `write:jobs`; running and saving results do not (`tasks/connect.md`).

## Pasted journeys (paste once, one yes)

When the user pastes or attaches a list of journeys, take the jobs from it and ask no question per job.
- Each journey becomes a job: `id`, `role`, `goal` (the user's words), `done_when` (from the list, or "none given"), `devices`, `collaborators`, `chain` when one role hands something to another (`{after: J2, gives: link | record | invite | text, what: "the trip's share link"}`) and `constraints` (the list's own rules). Mark them `source: pasted`.
- Write `jobs.json`, then `node <this folder>/jobs.mjs check --jobs jobs.json` (it names each problem by its path) and `node <this folder>/jobs.mjs plan --jobs jobs.json` (it adds what our rules will stop for each job and prints ONE table).
- Show that table and ask once: "Walk these jobs as written? (yes, or edit row N…)". Apply edits, check again, keep the list.
- Ask only what the list lacks and a walk needs (a role's test account, done-when words), all in one question.

## Local discovery (no account)

Everything runs on this computer against the site the user names: no account, no API key, no telemetry. Never read or use any `*_API_KEY` variable. The only network use is the user's site, installing Playwright if the user agrees, and GitHub if the user asks for issues.

Files you write, in the product's repository (or the folder the user names): `jobs.yaml`, `findings.md` and `problems.md` (meant to be committed), and `<out>/runs/<date>/` (screenshots and logs; `<out>` is `$JC_OUT_DIR` or `<repo>/.job-check`; add it to `.gitignore`).

1. **Read the repository (read only):** roles and permissions; ways in (sign-up, invitation, admin-created accounts, SSO, demo); plans and their gates; feature switches; the main things a customer creates; help pages, onboarding, any assistant.
2. **Walk the product yourself as each role, looking only** (a driver in look mode; `{"action":"signin"}` on the sign-in page). Open each menu, settings page and empty state. Note the words on screen and what is locked for the role.
3. **Ask the user at most 10 questions** (`AskUserQuestion`, up to 4 per call; yes/no or a pick, with "not sure"): only what the code and the walk cannot settle. Which jobs matter, which role real customers have, whether a gap is intended, which jobs each role cannot do without (`critical: true`). With no one to answer, write your best answer with `evidence: assumed` and list it under "Open questions".
4. **Write `jobs.yaml`:**

```yaml
# Customer jobs for <product>. Drafted by job-check from code @ <commit>, a look-only walk and the owner's answers.
# evidence: code | product (seen on screen) | owner (confirmed) | assumed
product: <name>
sites:
  look_only: [<addresses>]
  test_copy: <address or none>        # acting only here, and only because the owner said yes
dimensions:                           # only those that change a path
  - name: role
    values: [owner, editor, viewer]
    decided_in: <file>
    evidence: code
roles:
  - id: editor
    who: "<the person in plain words>"
    account_file: "<path outside the repo>"   # never the values
jobs:
  - id: J1
    role: editor
    job: "<what the customer wants, in their words>"
    done_when: ["<words that appear only after success>"]
    variants: ["<e.g. from scratch>", "<e.g. import a file>"]
    critical: true                           # the role cannot do without it (the role's score is its weakest critical job)
    steps_seen: ["<screen words, in order>"]   # from the walk; never given to the blind visitor
    evidence: product
    last_check: { date: null, verdict: null, run: null }
```
