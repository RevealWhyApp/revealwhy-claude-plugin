# @revealwhy/mcp-server

**Find what stops people on your website, fix it, and check that the fix held.** This is a Model Context
Protocol server for [RevealWhy](https://revealwhy.com). It lets Claude Code, Claude Desktop and any MCP client run
RevealWhy's test visitors on your site (a computer and two phones), read the problems they found, each with fix
instructions, send them to GitHub or Notion, and re-test after a fix. It also reads your site's recorded real
visits and the findings from them: drop-off and journeys, conversions and goals, A/B test verdicts and AI-agent
traffic. It reads, plus scoped write actions the owner approves; see Security.

> Using Claude Code? Install the **RevealWhy plugin** instead (`/plugin marketplace add RevealWhyApp/revealwhy-claude-plugin`,
> then `/plugin install revealwhy@revealwhy`). It bundles this server with ready-made audit skills.

## Quick start

1. In RevealWhy, open **Keys** (`https://my.revealwhy.com/p/<product id>/keys`) and create a key with scopes `read:analytics` and
   `read:findings`. It starts with `rw_`.
2. Add the server. Until the package is on npm, use the self-contained bundle from the public plugin repo
   (`git clone https://github.com/RevealWhyApp/revealwhy-claude-plugin`), whose file is
   `plugins/revealwhy/server/revealwhy-mcp.mjs`. The package is not yet published to npm;
   once it is, `node <bundle>` can be replaced with the npm package.

**Claude Code**

```bash
claude mcp add revealwhy --env REVEALWHY_API_KEY=rw_... --env REVEALWHY_PROJECT_ID=your-project-id -- node /path/to/revealwhy-mcp.mjs
```

**Claude Desktop** (`claude_desktop_config.json`)

```json
{
  "mcpServers": {
    "revealwhy": {
      "command": "node",
      "args": ["/path/to/revealwhy-mcp.mjs"],
      "env": { "REVEALWHY_API_KEY": "rw_...", "REVEALWHY_PROJECT_ID": "your-project-id" }
    }
  }
}
```

Requires Node.js 18 or later.

## Tools (127: 71 read-only, 51 writes, 5 that connect without a key)

Use `journey_episode` for a protected evidence link, `journey_story` to trace roles and alternatives, `prepare_journey` before walking a chain, `review_journey` after saving and `journey_notion` or `journey_github` for reviewed exports.
## Start with a situation

> Can the hotel invite an advisor and see the reply on the same request? Show me where either person gets stuck.

Use `journey_activity` to see access requests, automatic blocks and browser starts and stops for this local connection and saved journey. Each approval link counts once. The metric excludes questions outside the plugin. Hashed local event files next to the credentials are pruned on read after 30 days. Delete the journey-activity directory to clear local statistics.

For an explicitly requested full staging test, pass `complete=true` to `walk_journey` on start. Keep its session in the same MCP process. Use `sign_in_status` with `wait=true` after showing an approval link. Optional advanced controls are `REVEALWHY_WALK_POLICY=inspect_only` to restrict the MCP walker to inspection, or `no_access_requests` to prevent it requesting access on start. Server permissions always apply.

Run `journey_readiness` with the site and catalog version before testing. Page through the results or supply a journey ID to check its chain. Readiness reports prerequisites only. Keep inspections separate from completed journeys.

Use `find_journeys` to reuse an active goal. When missing, use `plan_journey` to preview goals, roles, handovers and success criteria. Confirm the preview before saving with `import_jobs`. Confirm the product, exact site and granted permissions before walking. Give each fresh visitor only a role, goal and current screen. Never supply code, past findings, expected controls or a route. Use `walk_journey` for protected browser steps and always stop the session. A login signal alone proves neither account access nor success. Keep the same request across handovers. Report missing access separately from product failures. Do not send mail, create accounts or enter passwords during a blind walk.

> Prepare a user test of this journey for three friends. Give me the links to send myself.

Use `create_journey_study` with the current journey ID and version, a verified HTTPS start page, audience and count. Preview with confirm=false, then confirm the details before creation. Camera stays off and masking is strict. Give each participant one private link. Never send invitations automatically. If only link creation failed, reuse the study ID with `create_participant_links`. For study creation request read:job_check and write:studies together with `sign_in`. The owner must explicitly approve user tests. Existing keys do not gain access automatically. Check recorder installation and consent before collecting data. Use `set_visitor_recording` only after explicit approval for the entire product. Keep real visits, participant tests and simulated walks separate.

A browser step does not publish a result. Review evidence before uploading with job-check. Preview each external ticket and confirm its destination before sending. If the machine uses a network proxy, use a current Node.js release with environment proxy support. Restart Claude Code after plugin installation.

Every tool except the local audit and the connect-without-a-key tools (`start_free`, `start_free_status`, `sign_in`, `sign_in_status`,
`add_product`) takes an optional `projectId`, which defaults to `REVEALWHY_PROJECT_ID`.

| Area | Tool | What it answers |
|---|---|---|
| Connect | `start_free` | No key yet: a link and a short code for the person to approve a free project. Nothing is created until they do |
| | `start_free_status` | Whether they approved. Once they have, this session has a read-only key for that project |
| | `sign_in` | An existing account: one link and a short code; the person picks their product and ticks what the assistant may do beyond reading (`scopes`) |
| | `sign_in_status` | Whether they approved. Once they have, this session is signed in to that product; the key is saved on this computer, never shown |
| Local | `audit_agent_journey` | Check one observed installation, connection, run, save or handover. Numeric aliases only. No account or network required. |
| | `connect_notion` | One link the product's owner opens to connect Notion (the existing browser flow); nothing secret passes through the chat |
| | `connect_github` | The same for GitHub |
| | `connection_status` | Whether Notion and GitHub are connected; after a connect link it waits up to about 25 seconds, then answers in one sentence |
| Overview | `get_project_status` | Is tracking healthy and is data processed? |
| Setup | `get_tracking_snippet` | The publishable key and the script tag to install RevealWhy on a site (never a secret key) |
| | `get_report` | KPIs, behavioural stories, top opportunities |
| | `get_traffic` | Daily sessions; `trafficClass` human / ai_agent / crawler |
| | `get_trends` | One metric by day / week / month from the permanent daily summaries (outlive raw data) |
| | `get_agent_traffic` | How AI assistants and crawlers read the site |
| Pages & journeys | `get_top_pages`, `list_pages` | Most-visited and analyzed pages |
| | `analyze_dropoff` | Where visitors leave, and the signals why |
| | `get_journey_analytics` | Paths, entry/exit, conversion paths (filter by date/device/country) |
| | `get_visitor_journeys` | Multi-session journeys per returning visitor |
| Attention & content | `get_top_elements`, `get_element_performance` | What gets seen, hovered and clicked |
| | `get_content_performance` | Which content is read, skimmed or ignored |
| | `get_attention_calibration` | Predicted vs measured attention |
| Conversions & goals | `list_conversion_goals`, `get_conversion_stats`, `list_conversion_events` | Goals, rates, events |
| | `list_goals`, `get_goal_journey`, `suggest_goals` | Goal performance, journey to goal, detected goals |
| Findings | `list_findings`, `get_finding`, `get_finding_evidence` | What to fix and why, with evidence |
| | `get_progress`, `get_audience`, `get_site_graph`, `list_template_groups` | Maturity, segments, structure |
| Experiments | `list_experiments`, `get_experiment_verdict` | A/B tests and always-valid verdicts with SRM |
| | `get_scoreboard`, `list_improvements`, `get_autopilot` | Cumulative impact and earned autonomy |
| Agent tasks | `list_agent_tasks`, `get_agent_task` | What to fix, in the shared agent-task shape (scope, element, evidence, basis, suggested change, measured impact, status) |
| | `report_fix` (write) | Tell RevealWhy a fix is live: marks it `fixed` and records what changed and when |
| | `set_finding_status` (write) | `sent_to_agent`, `fixed`, `dismissed` or `open`. Measured outcomes can't be set. A RevealWhy extension: not part of the shared agent-task contract |
| Heatmaps, replays & tests | `get_heatmap` | Measured clicks on one page, element by element |
| | `get_replay_link` | A dashboard link to one session's replay (members only, not a public share) |
| | `list_site_goals` | The site goals RevealWhy inferred, and which are confirmed |
| | `list_studies`, `get_study` | Research studies (`create_study`), their tasks and status; camera studies are `list_gaze_studies` |
| Actions | `start_ab_test` (write) | Create an A/B test as a draft; nothing reaches visitors until the owner approves the start |
| | `set_ab_test_status` (write) | Ask to conclude or archive a test; the owner approves it from the link RevealWhy returns |
| | `create_goal`, `confirm_site_goal` (write) | Configure a conversion goal; confirm, reject or rename an inferred site goal |
| | `create_study` (write) | Create a user test as a draft; nobody is invited until a project member opens it |
| Predicted & simulated | `predict_attention` (write, `run:synthetic`) | Where a visitor is likely to look, labelled Predicted (a model, not measured) |
| | `screen_variants` (write, `run:synthetic`) | A simulated check (AI walk-through) of 2 to 5 variant URLs before traffic: no rank or winner (at most 10 runs an hour per project) |
| | `start_journey_check` (write, `run:synthetic`) | Simulated agents try each journey as a sighted shopper, a keyboard and screen-reader user and an AI shopping agent; they always stop before payment (one check at a time, at most 6 an hour per project with a key) |
| | `get_journey_verdicts` (`run:synthetic`) | The latest journey check: "Blockers found", "Friction found", "No blockers found on this run" or "Stopped before payment" per journey and persona, with the fixed disclaimer |

| Eye tracking (beta, paid plans) | `get_eye_tracking_status` | Can this project run webcam eye-tracking studies, and if not, which step is missing (plan, switch, availability) |
| | `list_gaze_studies` | The project's camera studies and their camera mode (not the research studies of `list_studies`) |
| | `create_gaze_study` (write) | A study that requires the camera, for the public or the site's customers (never employees or students) |
| | `create_participant_links` (write) | One short link per participant |
| | `get_gaze_quality` | Per participant: did eye tracking run, its quality band, the device |
| | `get_gaze_metrics`, `get_gaze_heatmap` | Measured gaze per element and the page heatmap, with quality bands; abstains with a reason when there is not enough data |

### The test flow (in the app's order)

A coding agent can set up a product, plan and run a test, read the results, send problems out as tickets, write a report
and automate it, all through the same routes and guards the app uses. Everything it does shows in the app under
**Settings → Coding agents → Recent agent actions**. The owner makes the agent's key in the app and ticks what it may do:
`run:tests` and `read:findings` always, and `write:setup`, `write:accounts` and `write:tickets` each only when ticked (they are
never implied by `manage:project`, and only work while the person who made the key is still an owner).

| Step | Tool | What it does |
|---|---|---|
| 1 Your website | `add_product` (free start) | A product is made by a person; this starts a free one the person approves in the browser |
| | `get_ownership_record`, `start_ownership_proof`, `check_ownership` | The record to publish to prove the site is the owner's (the agent starts it and, if it works on the site's code, adds the meta tag itself; a DNS record is the person's), and a check that never proves anything by itself |
| | `allow_on_own_address` | Spec 19.144: with the owner's confirm permission (`write:confirm`), lets test visitors sign in, fill in forms and pay with test cards on the site's own address; the server's warning first, a fresh proof needed; shown to the owner as done by the agent, who can turn it off |
| | `list_test_copies`, `add_test_copy` | Test copies of the site. Declaring one a test copy is the owner's statement in the app |
| 2 Who uses it | `list_kinds`, `add_kind`, `describe_kind`, `write_kind_profile`, `read_kind_profile`, `set_trait_card` | Kinds of user and their cards (never accessibility needs; never replacing a trait the owner set); `write_kind_profile` has RevealWhy write a kind's profile from its description (no model); it must be marked read before any test uses it: by the owner in the app, or (spec 19.144) by the agent with `read_kind_profile` under `write:confirm`, which shows the statements and a hash first and marks only that hash |
| 3 Their goals | `suggest_test_goals`, `add_test_goal`, `list_test_goals`, `draft_goal_steps`, `confirm_test_goal` | Ideas stay unticked until picked; a test visitor writes a goal's steps (`draft_goal_steps`, which needs `write:setup` and `run:tests` and spends model money within the product's limits); a goal is a draft until it is confirmed (`confirm_test_goal`, which needs an owner-approved key with `write:confirm`, or the owner in the app) |
| Managed setup | `register_managed_login`, `prepare_returning_owner`, `prepare_test_team` | Register a managed test login or prepare the first product and journey for a managed RevealWhy owner. Reopen after an uncertain save before trying again. Team setup pairs two managed browsers for one member invitation without passing the private link through chat. |
| 4 Test accounts | `ensure_journey_testers`, `make_tester`, `list_testers`, `add_test_account`, `set_sign_in_service` | `make_tester`: a RevealWhy address and an account RevealWhy makes, no password goes in or out. `set_sign_in_service`: names the one hosted sign-in address (such as Auth0) a proved test copy's sign-in passes through, the only place test passwords may be typed besides the copy. `add_test_account`: a login the agent already holds from the owner's secret store; the password goes in once, is sealed by the server and never comes out |
| | `name_test_thing`, `list_test_things` | Things on a test copy that tests may use |
| 5 Review and run | `plan_test` | The estimate: tries, minutes, money, screen sizes, visitors, the month's spending, every refusal. Gives a `plan_id` |
| | `start_test`, `stop_test`, `get_test_progress` | `start_test` is refused without the `plan_id` and starts exactly that plan |
| | `check_preview` | A paid test of a preview address; needs a `plan_id` too |
| Results | `get_test_results`, `list_test_issues`, `get_test_issue`, `why_could_not_tell` | As honest as the app: thin results give counts only, could-not-tell is never a pass, test visitors are simulated. `get_test_issue` returns the finding page's own data (the Finding contract: headline, context, steps, expected vs happened, cause, fix, done when, the developer block), what holds it back, and a link to the page for its pictures and replay |
| Jobs | `import_jobs`, `list_jobs`, `get_latest_results` | The product's job list (job-list/1) and its journeys. `import_jobs` previews pasted jobs (stores nothing), then saves exactly that list only with `confirm: true` and the `preview_id`, after the person said yes (a key an owner gave with `write:jobs`). `list_jobs`: each job's latest check, trend and open findings. `get_latest_results`: the newest job check, short (`read:job_check`) |
| Fixing | `send_to_github`, `send_to_notion` | Preview first (what leaves RevealWhy, masked), then send with the preview's hash |
| | `mark_fix_shipped`, `retest` | A fix is deployed; test it again |
| Report | `get_test_report` | Markdown, from the same reads as the app |
| Automate | `list_schedules`, `set_schedule`, `pause_schedule` | Weekly or after a release; pausing only (starting again and removing are the owner's) |

No tool can turn on a live-site switch or a test-payment tick, confirm a goal, or take or return a password. The old
product's tools above are marked **legacy** in the catalog; they keep working. The plugin's skill `test-this-project`
drives the whole flow.

The eye-tracking tools need a key with `read:gaze` (reads) and `write:studies` (creating camera studies and
participant links). Eye tracking is a free beta on the paid plans, and a project member switches it on in **Settings → Eye
tracking**; turning it on is not something an agent can do. Gaze answers are measured, carry the server's quality band
and abstain when there is not enough data: report them that way.

The writes need a key with the `write:findings` scope as well (`predict_attention`, `screen_variants` and `start_journey_check` need
`run:synthetic`, and the two eye-tracking study writes `write:studies`, instead). A/B tests and studies an assistant creates are drafts, and changing a test's status is the
owner's approval: nothing reaches a visitor or participant until the owner starts it. A task's status runs `open` → `sent_to_agent` →
`fixed` → `verifying` → `verified` / `not_improved` / `inconclusive` / `not_enough_data`, or `dismissed`; only
RevealWhy's measurement sets the last four, and `measured_impact` stays null until it has.

**Prompts:** `site_audit`, `why_not_converting`, `experiment_review` and `ai_traffic_report`.

## The honesty contract

Findings carry `basis` (proven › observed › principle › simulated), a calibrated `confidence`, and an evidence
layer: `expectedLift` (a research `prior` until your own tests make it `rw_calibrated`), `percentileFrame`
and `prerequisiteChecks`. The server passes these through untouched, and its instructions tell the model
never to upgrade them.

## Configuration

| Variable | Default |
|---|---|
| `REVEALWHY_API_KEY` | required (legacy `INSIGHTFLOW_API_KEY` accepted) |
| `REVEALWHY_PROJECT_ID` | none; pass `projectId` per call |
| `REVEALWHY_API_URL` | `https://beta.revealwhy.com` |
| `REVEALWHY_APP_URL` | `https://my.revealwhy.com` (links to a problem's page, its pictures and replay) |
| `REVEALWHY_MAX_RESPONSE_CHARS` | `60000` (larger results are truncated with a note) |
| `REVEALWHY_FINDINGS_FIXTURE` | dev only: serve the findings tools from a local JSON file |

Without a key, the server still starts, and each tool returns setup instructions instead of failing.

## Troubleshooting

- **401**: the key is missing, mistyped or revoked.
- **403 "lacks the required scope"**: recreate the key with both read scopes (and the write scope a write tool lists; see Security).
- **403 "Access denied to this project"**: the key belongs to a different project.
- **Empty results**: the tracking snippet isn't installed yet, or there's no traffic yet.

## Development

The plugin runs `plugins/revealwhy/server/revealwhy-mcp.mjs`, a deterministic esbuild bundle of `mcp-server/src`. To rebuild it:

```bash
cd mcp-server
npm ci
npm run build    # typecheck + dist/
npm run bundle   # regenerates ../plugins/revealwhy/server/revealwhy-mcp.mjs
```

This repository is published from the RevealWhy monorepo; open issues here.

## Security

- Most tools only read. 11 tools write, and each needs a scope the key must carry:
  - `write:findings`: `report_fix` and `set_finding_status` (move a task through its lifecycle; nothing is deleted,
    and `set_finding_status open` undoes either), `start_ab_test` (creates a **draft** test), `set_ab_test_status`
    (the owner's approval to start, pause or stop a test), `create_goal`, `confirm_site_goal` and `create_study`
    (a draft study).
  - `run:synthetic`: `predict_attention` and `screen_variants` (labelled simulated runs, rate-limited).
  - `write:studies`: `create_gaze_study` and `create_participant_links`.
  Nothing an assistant creates reaches a visitor or participant until the owner starts it.
- Use scoped `rw_…` keys, which are hashed at rest and revocable. Avoid the site's tracking key: it is
  embedded in your public pages.
- Keys are never logged. All traffic goes over HTTPS to the configured API URL only.

MIT

## API changes

- **3 Dec 2026 (round 24):** `severity` on `GET /api/projects/:projectId/tests/issues` rows and on
  `GET /api/projects/:projectId/tests/issues/:issueId` now follows the finding's state, as every founder screen says it:
  a finding our own test caused (`ours`) or a page check is `minor`, and a finding that stops a goal is never `minor`.
  List rows counted in What to change carry `to_change: true`. `GET /api/projects/:projectId/to-change` is the one
  count of things to change (page checks included), ranked; the products list, Home and Progress counts read it.
