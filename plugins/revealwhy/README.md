# RevealWhy for Claude Code

## Add a test login without sharing a password

> Add the operator role for this test email on staging. It uses the same password as our hotel test account. Check that the operator can sign in, then stop.

The assistant can use `add_test_account` with `reuse_from_role`. The source must be an agent-approved login saved by the same owner's agent on the same test copy and sign-in page. Give the assistant account setup and testing access. RevealWhy seals an independent copy on the server. Changing one password later does not change the other. The website account must already exist. Never paste passwords into chat.

## Start with a situation

> Can the hotel invite an advisor and see the reply on the same request? Show me where either person gets stuck.

Run `journey_readiness` with the site and catalog version before testing. Page through the results or supply a journey ID to check its chain. Readiness reports prerequisites only. Keep inspections separate from completed journeys.

Use `find_journeys` to reuse an active goal. When missing, use `plan_journey` to preview goals, roles, handovers and success criteria. Confirm the preview before saving with `import_jobs`. Confirm the product, exact site and granted permissions before walking. Give each fresh visitor only a role, goal and current screen. Never supply code, past findings, expected controls or a route. Use `walk_journey` for protected browser steps and always stop the session. A login signal alone proves neither account access nor success. Keep the same request across handovers. Report missing access separately from product failures. Do not send mail, create accounts or enter passwords during a blind walk.

> Prepare a user test of this journey for three friends. Give me the links to send myself.

Use `create_journey_study` with the current journey ID and version, a verified HTTPS start page, audience and count. Preview with confirm=false, then confirm the details before creation. Camera stays off and masking is strict. Give each participant one private link. Never send invitations automatically. If only link creation failed, reuse the study ID with `create_participant_links`. For study creation request read:job_check and write:studies together with `sign_in`. The owner must explicitly approve user tests. Existing keys do not gain access automatically. Check recorder installation and consent before collecting data. Use `set_visitor_recording` only after explicit approval for the entire product. Keep real visits, participant tests and simulated walks separate.

A browser step does not publish a result. Review evidence before uploading with job-check. Preview each external ticket and confirm its destination before sending. If the machine uses a network proxy, use a current Node.js release with environment proxy support. Restart Claude Code after plugin installation.


**Find what stops people on your website, fix it from Claude Code, and check that the fix held.**

Without it, you guess: visitors leave, and nobody can say exactly what broke or whether last week's fix worked.
With it, RevealWhy's test visitors try your site in a real browser, on a computer and two phones, the way your
customers do. You get one short list of what to change, worst first. Each problem comes with fix instructions:
where, what happens, what should happen, how to check. Claude reads them, fixes the code, and starts a re-test
of just those steps. The problem closes, or it comes back.

```
> Test my site and tell me what's broken
> Fix the worst problem RevealWhy found, then re-test it
> Send the sign-up problems to GitHub as issues
> Give me the test report
```

## Why it's different

- **Only what was seen.** A problem is called confirmed only after a second run meets it again. Estimates are
  labelled as estimates.
- **One list, one item per cause.** On our own test site, 78 noisy rows became 27 clear problems, one per cause.
- **Fix instructions, not advice.** Each problem says where, what happens, what should happen and how to check,
  ready for you, your developer or Claude.
- **It closes the loop.** A re-test runs only the steps that showed the problem. It closes, or it comes back.
- **Safe on real sites.** Test visitors never place an order. On a live site they only look; signing in, forms
  and test payments happen on a test copy. Only sites you've proven are yours get tested.
- **Real visits too.** With your visitors' consent, the same plugin reads recorded visits and the findings
  from them (the analytics and findings tools below).

## What's included

<!-- generated:tools -->
**127 MCP tools**: 71 read-only, 51 that write (`start_ab_test`, `set_ab_test_status`, `create_goal`, `confirm_site_goal`, `predict_attention`, `screen_variants`, `start_journey_check`, `create_study`, `connect_notion`, `connect_github`, `report_fix`, `set_finding_status`, `create_gaze_study`, `create_participant_links`, `start_ownership_proof`, `check_ownership`, `add_test_copy`, `add_kind`, `describe_kind`, `write_kind_profile`, `set_trait_card`, `suggest_test_goals`, `add_test_goal`, `draft_goal_steps`, `confirm_test_goal`, `read_kind_profile`, `allow_on_own_address`, `make_tester`, `set_sign_in_service`, `add_test_account`, `name_test_thing`, `prepare_test_team`, `prepare_returning_owner`, `register_managed_login`, `ensure_journey_testers`, `journey_notion`, `journey_github`, `plan_journey`, `walk_journey`, `create_journey_study`, `set_visitor_recording`, `import_jobs`, `start_test`, `stop_test`, `check_preview`, `send_to_github`, `send_to_notion`, `mark_fix_shipped`, `retest`, `set_schedule`, `pause_schedule`; they need a key with `write:findings` or `run:synthetic` or `read:findings` or `write:studies` or `run:tests` or `write:setup` or `write:confirm` or `write:accounts` or `write:tickets` or `write:jobs` or `write:recording` or `write:fix_shipped` as listed below, and never change your site), and 5 that connect a new session without a key (`start_free`, `start_free_status`, `sign_in`, `sign_in_status`, `add_product`; the person approves in the browser; the session gets a key that reads, plus only what the owner ticks).

| Tool | What it does | Access |
|---|---|---|
| `get_project_status` | Project status | read (`read:analytics`) |
| `get_tracking_snippet` | Tracking snippet to install | read (`read:analytics`) |
| `get_report` | Executive report | read (`read:analytics`) |
| `get_traffic` | Traffic over time | read (`read:analytics`) |
| `get_trends` | Long-range trends | read (`read:analytics`) |
| `get_agent_traffic` | AI agent & bot traffic report | read (`read:analytics`) |
| `get_top_pages` | Top pages | read (`read:analytics`) |
| `list_pages` | Analyzed pages | read (`read:analytics`) |
| `analyze_dropoff` | Drop-off analysis | read (`read:analytics`) |
| `get_journey_analytics` | Journey analytics | read (`read:analytics`) |
| `get_visitor_journeys` | Returning-visitor journeys | read (`read:analytics`) |
| `get_top_elements` | Top elements on a page | read (`read:analytics`) |
| `get_element_performance` | Element performance | read (`read:analytics`) |
| `get_content_performance` | Content performance | read (`read:analytics`) |
| `get_attention_calibration` | Attention calibration | read (`read:findings`) |
| `list_conversion_goals` | Conversion goals | read (`read:analytics`) |
| `get_conversion_stats` | Conversion stats | read (`read:analytics`) |
| `list_conversion_events` | Conversion events | read (`read:analytics`) |
| `list_goals` | Goals with performance | read (`read:findings`) |
| `get_goal_journey` | Journey to a goal | read (`read:findings`) |
| `suggest_goals` | Suggested goals | read (`read:findings`) |
| `list_findings` | Findings | read (`read:findings`) |
| `get_finding` | Finding | read (`read:findings`) |
| `get_finding_evidence` | Finding evidence | read (`read:findings`) |
| `get_progress` | Findings progress | read (`read:findings`) |
| `get_audience` | Audience segments | read (`read:findings`) |
| `get_site_graph` | Site graph | read (`read:findings`) |
| `list_template_groups` | Page template groups | read (`read:findings`) |
| `list_experiments` | Experiments | read (`read:findings`) |
| `get_experiment_verdict` | Experiment verdict | read (`read:findings`) |
| `get_scoreboard` | Scoreboard | read (`read:findings`) |
| `list_improvements` | Improvements | read (`read:findings`) |
| `get_autopilot` | Autopilot readiness | read (`read:findings`) |
| `list_agent_tasks` | Agent tasks | read (`read:findings`) |
| `get_agent_task` | Agent task | read (`read:findings`) |
| `start_ab_test` | Create an A/B test (draft) | **writes** (`write:findings`) |
| `set_ab_test_status` | Ask the owner to conclude or archive an A/B test | **writes** (`write:findings`) |
| `create_goal` | Create a conversion goal | **writes** (`write:findings`) |
| `list_site_goals` | Site goals | read (`read:findings`) |
| `confirm_site_goal` | Confirm a site goal | **writes** (`write:findings`) |
| `get_heatmap` | Page heatmap | read (`read:analytics`) |
| `get_replay_link` | Session replay link | read (`read:analytics`) |
| `predict_attention` | Predicted attention for a page | **writes** (`run:synthetic`) |
| `screen_variants` | Screen variants before traffic | **writes** (`run:synthetic`) |
| `start_journey_check` | Start a journey check | **writes** (`run:synthetic`) |
| `get_journey_verdicts` | Journey check verdicts | read (`run:synthetic`) |
| `create_study` | Create a user test (draft) | **writes** (`write:findings`) |
| `list_studies` | User tests | read (`read:findings`) |
| `get_study` | One user test | read (`read:findings`) |
| `start_free` | Start RevealWhy free | connects (no key needed) |
| `start_free_status` | Finish starting free | connects (no key needed) |
| `sign_in` | Sign in to RevealWhy | connects (no key needed) |
| `audit_agent_journey` | Check an agent journey for friction and missing proof | local only (no key needed) |
| `sign_in_status` | Finish signing in | connects (no key needed) |
| `connect_notion` | Connect Notion | **writes** (`read:findings`) |
| `connect_github` | Connect GitHub | **writes** (`read:findings`) |
| `connection_status` | Check connections | read (`read:findings`) |
| `report_fix` | Report a fix | **writes** (`write:findings`) |
| `set_finding_status` | Set task status | **writes** (`write:findings`) |
| `get_eye_tracking_status` | Eye tracking (beta, paid plans): status | read (`read:gaze`) |
| `list_gaze_studies` | Eye tracking (beta, paid plans): camera studies | read (`read:gaze`) |
| `create_gaze_study` | Eye tracking (beta, paid plans): create a study | **writes** (`write:studies`) |
| `create_participant_links` | Participant links | **writes** (`write:studies`) |
| `get_gaze_quality` | Eye tracking (beta, paid plans): quality per participant | read (`read:gaze`) |
| `get_gaze_metrics` | Eye tracking (beta, paid plans): element table for a page | read (`read:gaze`) |
| `get_gaze_heatmap` | Eye tracking (beta, paid plans): heatmap for a page | read (`read:gaze`) |
| `add_product` | Add a product (free start) | connects (no key needed) |
| `get_ownership_record` | Ownership record for the site | read (`read:findings`) |
| `start_ownership_proof` | Start the site ownership proof | **writes** (`run:tests`) |
| `check_ownership` | Check the ownership record | **writes** (`run:tests`) |
| `list_test_copies` | Test copies of the site | read (`write:setup`) |
| `add_test_copy` | Add a test copy | **writes** (`write:setup`) |
| `list_kinds` | Kinds of user | read (`read:findings`) |
| `add_kind` | Add a kind of user | **writes** (`write:setup`) |
| `describe_kind` | Describe a kind of user | **writes** (`write:setup`) |
| `write_kind_profile` | Write a kind's profile | **writes** (`write:setup`) |
| `set_trait_card` | Set a trait on a kind's card | **writes** (`write:setup`) |
| `suggest_test_goals` | Suggest goals for a kind of user | **writes** (`write:setup`) |
| `add_test_goal` | Add a goal | **writes** (`write:setup`) |
| `list_test_goals` | Goals of the product | read (`write:setup`) |
| `draft_goal_steps` | Write a goal's steps | **writes** (`write:setup`) |
| `confirm_test_goal` | Confirm a goal's steps | **writes** (`write:confirm`) |
| `read_kind_profile` | Read a kind of user's profile | **writes** (`write:confirm`) |
| `allow_on_own_address` | Allow test visitors to do everything on the site | **writes** (`write:confirm`) |
| `make_tester` | Make a RevealWhy tester | **writes** (`write:accounts`) |
| `set_sign_in_service` | Name a test copy's sign-in service | **writes** (`write:accounts`) |
| `add_test_account` | Add a test account | **writes** (`write:accounts`) |
| `list_testers` | RevealWhy testers | read (`write:accounts`) |
| `name_test_thing` | Name things on a test copy | **writes** (`write:setup`) |
| `list_test_things` | Named things on a test copy | read (`write:setup`) |
| `prepare_test_team` | Prepare an isolated RevealWhy team member | **writes** (`write:setup`) |
| `prepare_returning_owner` | Prepare the managed owner’s first demo product | **writes** (`write:setup`) |
| `register_managed_login` | Register a managed test login | **writes** (`write:accounts`) |
| `ensure_journey_testers` | Prepare the test logins for a saved journey | **writes** (`write:accounts`) |
| `journey_notion` | Review or send journey issues to Notion | **writes** (`write:tickets`) |
| `journey_github` | Review or send journey issues to GitHub | **writes** (`write:tickets`) |
| `plan_journey` | Add a situation or a chain to the existing catalog | **writes** (`write:jobs`) |
| `walk_journey` | Take one step in a protected browser | **writes** (`run:tests`) |
| `create_journey_study` | Prepare a user test for friends or customers | **writes** (`write:studies`) |
| `set_visitor_recording` | Start or stop recording for this product | **writes** (`write:recording`) |
| `import_jobs` | Import the product's job list | **writes** (`write:jobs`) |
| `plan_test` | Plan a test: read the estimate | read (`run:tests`) |
| `start_test` | Start the test | **writes** (`run:tests`) |
| `stop_test` | Stop a test | **writes** (`run:tests`) |
| `get_test_progress` | Test progress | read (`read:findings`) |
| `check_preview` | Test a preview of the site | **writes** (`run:tests`) |
| `get_test_results` | Test results | read (`read:findings`) |
| `list_test_issues` | Problems found | read (`read:findings`) |
| `get_test_issue` | One problem found | read (`read:findings`) |
| `why_could_not_tell` | Why a goal could not be told | read (`read:findings`) |
| `journey_activity` | Review journey interruptions | read (`read:job_check`) |
| `journey_episode` | Open the exact issue behind a RevealWhy link | read (`read:job_check`) |
| `journey_story` | Trace a journey across roles, devices and saved checks | read (`read:job_check`) |
| `prepare_journey` | Prepare a fresh journey or recheck | read (`read:job_check`) |
| `review_journey` | Explain the latest saved check and compare equivalent attempts | read (`read:job_check`) |
| `journey_readiness` | Check what can run | read (`read:job_check`) |
| `find_journeys` | Find saved journeys without revealing earlier outcomes | read (`read:job_check`) |
| `list_jobs` | The product's jobs and their latest checks | read (`read:job_check`) |
| `get_latest_results` | The latest job check, short | read (`read:job_check`) |
| `send_to_github` | Send a problem to GitHub | **writes** (`write:tickets`) |
| `send_to_notion` | Send a problem to Notion | **writes** (`write:tickets`) |
| `mark_fix_shipped` | Report that a fix is shipped | **writes** (`write:fix_shipped`) |
| `retest` | Test the fixed problems again | **writes** (`run:tests`) |
| `get_test_report` | Test report (markdown) | read (`read:findings`) |
| `list_schedules` | Test schedules | read (`read:findings`) |
| `set_schedule` | Set a test schedule | **writes** (`write:setup`) |
| `pause_schedule` | Pause a test schedule | **writes** (`write:setup`) |
<!-- /generated:tools -->

<!-- generated:skills -->
**10 skills.** Claude uses these automatically, or you can invoke them by name:

| Skill | For |
|---|---|
| `ab-test-readout` | Read out A/B test and experiment results correctly — winner, loser or inconclusive, lift, sample ratio mismatch (SRM) and whether it's safe to call — plus the cumulative impact scoreboard. |
| `ai-agent-traffic` | Measure how AI assistants and bots (ChatGPT, Claude, Perplexity, Gemini agents, crawlers) visit and read your website versus humans — volume, trend and which pages they read — for AI visibility / GEO (generative engine optimization). |
| `cro-audit` | Full website conversion (CRO) audit grounded in real visitor behaviour — KPIs, where visitors drop off, ignored CTAs, unread content, and a ranked fix list with evidence, confidence and expected lift. |
| `cta-attention-audit` | Find call-to-action buttons visitors actually SEE but don't click, using measured exposure and attention (not guesswork heatmaps), with a cited expected lift and prerequisite checks. |
| `eye-tracking-study` | Run a webcam eye-tracking study on a page with Eye tracking (beta, paid plans): set it up, get one participant link per person, then read measured gaze back with its quality bands. |
| `funnel-conformance` | Find the exact funnel step where visitors are lost — abandon vs detour — ranked by recoverable conversions, from real journeys on your site. |
| `job-check` | Run all saved journeys for a connected RevealWhy product (including requests in other languages). |
| `revealwhy-install` | Install RevealWhy analytics into the codebase you are working in: detect the framework and the existing cookie-consent setup, add one consent-gated loader module, wire 3–8 key product events, document it in CLAUDE.md, and verify. |
| `revealwhy-setup` | Set up or troubleshoot the RevealWhy plugin connection: start free from the conversation (start_free), or create a scoped API key, configure REVEALWHY_API_KEY and REVEALWHY_PROJECT_ID, verify the connection and the tracking snippet. |
| `test-this-project` | Test this project with RevealWhy: drive the whole test flow from here, in the app's order: set up the product, plan and run a test with simulated visitors, read the results, turn problems into GitHub or Notion tickets, report fixes, re-test, write a report and set a schedule. |
<!-- /generated:skills -->

**4 guided prompts** run as slash commands from the MCP server: `site_audit`, `why_not_converting`,
`experiment_review` and `ai_traffic_report`.

## Install

Inside Claude Code:

```
/plugin marketplace add RevealWhyApp/revealwhy-claude-plugin
/plugin install revealwhy@revealwhy
```

Start a new Claude Code session and ask “Check hotel onboarding on my staging site, including delegation.” Provide the website if Claude cannot identify the product. No installation form or tracking snippet is required to check saved journeys.

Claude checks the current connection first. If needed, open the sign-in link, match the code and approve the named product. RevealWhy saves the connection for later sessions. You can revoke it in product settings. Do not paste passwords or API keys into chat.

For a new account ask “Start RevealWhy free”. Visitor analytics require a separate recorder installation. Node.js 18 or later is required.

If you previously configured a manual key through the plugin settings, use browser sign-in once or configure the standalone MCP server below. Existing RevealWhy browser grants stored on this device are reusable.

**Without the plugin** (MCP server only, any MCP client): clone this repo and point your client at the
bundled server:

```bash
claude mcp add revealwhy --env REVEALWHY_API_KEY=rw_... --env REVEALWHY_PROJECT_ID=... -- node /path/to/revealwhy-claude-plugin/plugins/revealwhy/server/revealwhy-mcp.mjs
```

## Test whether newcomers can do their jobs

The `job-check` skill walks your product the way a newcomer would. It drafts your customers' jobs from your code (or from
your answers, when the code isn't on your computer), confirms them with you, then walks each job blind in a real browser,
taking a screenshot after every action. For each job you get one verdict: done, done with a struggle, not done, or could
not tell, with the screenshots and the steps that show why.

**1. Install.** The `revealwhy` plugin includes it; nothing else to install:

```
/plugin marketplace add RevealWhyApp/revealwhy-claude-plugin
/plugin install revealwhy@revealwhy
```

Restart Claude Code once after installing, so the plugin's guard is loaded. The guard keeps your test account file
unread by anyone but the browser driver, and keeps each blind helper to its one command.

**2. Set up.** Ask Claude *"set up job-check"*. It checks Node.js (18 or later), and asks before installing Playwright and
Chromium into `~/.job-check/browser`, outside your repository. It asks a few questions about your product: its address,
whether the helpers may act there (a test copy or your live site) or only look, the sign-in service, and one test account
per role. It saves the answers in `.job-check/product.json`, in your repository or, for a product whose code isn't here,
in a folder you name (such as `~/revealwhy-tests/my-product/`). That file holds settings and the **names** of the
environment variables that hold each test account, never a password: you set the variables yourself, in your own shell.

**3. The first run.** Ask *"use RevealWhy to check whether newcomers can do their jobs in my product"*. Claude drafts the
jobs, asks you to confirm them, walks each one, and writes `jobs.yaml`, a findings register and a run folder with the
screenshots. It looks only unless you named a place to act. Where it acts, it never moves money, never writes to a real
person, never asks your team for a plan, a demo or a quote, never touches passwords or keys, and deletes only what it
created itself.

**What a verdict rests on.** The browser driver keeps its own record of every walk, and a verdict is saved only when
that record supports it. "Done" needs the journey's success words on the screen at some step, absent at the start, with a
picture of that step. "Not done" needs a walk that your product or the visitor ended: when our own side ended it (the site
did not answer, the test account could not sign in, the session was lost, our safety stop, our step budget, or the site
was updated during the walk), the walk is saved as "could not tell" with that reason. A blank or failed screenshot is
retried once and marked. A give-up that rests on one visitor's word waits for a second visitor; one whose cause the driver
recorded (a press that changed nothing, a server error, a covered button, patience run out) stands on one walk. Each saved check names the plugin version and the build of your
site that was walked. A blocked walk is frozen up to its last step, so a fix can be rechecked in seconds before one new
blind walk confirms it.

**4. Connect.** After a run, Claude offers to send it to RevealWhy. Connecting is a sign-in with a code, with no key to
copy: Claude shows you a code and a link, you sign in and pick (or add) the product, and approve. Before anything is sent,
Claude shows you exactly what would go: the jobs and verdicts, the findings, and each screenshot with its size. It sends
only after you say yes, and asks again for every later run.

**5. Where the results appear.** In RevealWhy, under your product: each run with every job's verdict, its steps and
screenshots, and the findings; after the next run, what changed per job (fixed, newly broken, still broken, still done).

## Privacy & safety

- **Reads by default; writes only with the right scope.** With a `write:findings` key, Claude can report fixes
  (`set_finding_status`, `report_fix`; a reported fix waits for the owner to confirm it in RevealWhy before anything is
  checked), create goals (`create_goal`, `confirm_site_goal`), and create A/B tests and user tests (`start_ab_test`,
  `create_study`) as **drafts**: nothing reaches a visitor or participant until you start it. `set_ab_test_status` only
  asks: RevealWhy returns an approval link for the owner. With `run:synthetic`, `predict_attention` and
  `screen_variants` run a model and a simulated panel, labelled Predicted / simulated, never measured. `start_free` and
  `start_free_status` connect a session that has no key: nothing is created until a signed-in person approves in the
  browser, and the key they hand over can only read. With `write:studies`, `create_gaze_study` and
  `create_participant_links` set up a camera (eye-tracking) study; participants consent on their own screen first, and
  turning eye tracking on for a project stays with its members. No tool can change your site or your settings, or start
  or stop an experiment without your approval.
- **Scoped keys.** Use a `rw_…` key limited to analytics and findings for one project. It is stored hashed
  and you can revoke it at any time.
- **One destination.** The MCP server only talks to the RevealWhy API. Results go to Claude only for the
  tools Claude calls, and each result is capped in size.

## Configuration

The plugin sets the API key, project ID and the two addresses from its install settings. For the standalone server, these
environment variables apply:

| Variable | Required | Default |
|---|---|---|
| `REVEALWHY_API_KEY` | yes, unless you start free (`start_free`) | — |
| `REVEALWHY_PROJECT_ID` | recommended | — (otherwise pass `projectId` per call) |
| `REVEALWHY_API_URL` | another RevealWhy server only | `https://beta.revealwhy.com` |
| `REVEALWHY_APP_URL` | another RevealWhy server only | `https://my.revealwhy.com` (links to a problem's page) |
| `REVEALWHY_MAX_RESPONSE_CHARS` | no | `60000` |

## Owner approval

An API key can only ever create a test or a study as a draft: starting, stopping, concluding or archiving one
needs the project owner's approval, so the API answers `403 owner_confirm_required` with an `approveUrl` the owner
opens to confirm.

MIT licensed · [revealwhy.com](https://revealwhy.com)

## Running with fewer interruptions

Ask for a complete test on an approved staging site. The plugin checks capabilities and uses the same browser mode until that walk stops. For inspection only, say “Look only”. You can also restrict the MCP walker locally with REVEALWHY_WALK_POLICY=inspect_only or prevent automatic access requests on walk start with REVEALWHY_WALK_POLICY=no_access_requests.

Ask “How often did this journey need access?” to review local browser starts, blocked starts and distinct access requests from full walk starts. These counts exclude separate chat questions, manual sign-ins and approval requests outside the walker. Event files contain timestamps and categories under hashed names in the journey-activity folder next to the credentials. Reports cover the last 30 days and prune older entries on read. Delete that folder to clear them.
