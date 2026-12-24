# Connect to RevealWhy, test accounts for a role, save a run

Keep run files in a private folder. The claim code and keys stay in files only the commands read.

## One approval covers the journey

- `node <this folder>/connect.mjs status` first (or `sign_in_status` over MCP). A local grant is a hint: for older grants `null` means unknown, not missing.
- **MCP already signed in:** in a private folder run `node <this folder>/connect.mjs reuse --run-site <approved HTTPS origin>` (`--project <approved ID>` when two products share a site). It needs no second key for the CLI, screenshots or upload. Confirm the product ID and the catalog.
- **No connection, and the owner asked to connect:** `connect.mjs start --journeys [--run-site <exact HTTPS origin>]`, or over MCP `sign_in` (with `product_hint` set to the exact product UUID when you came from a product or journey link, `test_staging=true` and the exact site for a full staging run, `manage_journeys=true` to create, run and save in one approval). Show the complete approval link and the matching code in your very next message, then `connect.mjs finish` (or `sign_in_status` with `wait=true`) and go on when approved. Stop on refusal or expiry; open no second request.
- **A missing permission:** name that one permission, and add it on the existing connection: `sign_in` with `{"change_access":true,"scopes":["write:jobs"]}` (or `["write:tickets"]`). Only the added permission needs approval. Keep the draft, finish active checks first, and for an import that asked for approval retry `import_jobs` with the same `preview_id` (preview again if it expired or the catalog changed).
- A different product or site is a stop, even when the names look alike. If the site is ambiguous, ask for the exact existing product.
- If a tool exists on the server but not in the client, reload the plugin (restart Claude Code) before asking for any access. For install or permission trouble call `audit_agent_journey` with preflight only.

## Test accounts for a role

- Before a signed-in walk read `prepare_journey.rolePlan`. For each missing login use `ensure_journey_testers` once, with the exact catalog version and only the roles that need a login. Link guests stay signed out.
- For missing test accounts look at `list_test_copies`, `list_kinds` and `list_testers`; when it is authorized and unambiguous use `make_tester` for the exact role on the verified copy, then check readiness again.
- **The owner gives a test e-mail that shares the team's test password:** check the approved site and test copy, the journey's role ID and the matching signed-in user kind (they can differ; create a missing kind with `add_kind` when authorized). Use `add_test_account` with the new username, role and `kind_id`, and `reuse_from_role` set to a known matching role on the same copy and sign-in URL, with no password. If the source role is ambiguous, ask which one. It needs `write:accounts` and `run:tests`; the server stores its own copy.
- An existing role's account is not replaced or reassigned to get round a rejected login. On a failed sign-in stop and link to Test accounts.
- A provisioned mailbox, a saved login or a session signal does not show the role signed in: confirm the role on the screen.
- RevealWhy's own self-test workspace only: `prepare_test_team` with the returning owner and shared member tasks (two separate sessions; only the managed member receives the invitation; stop both setup sessions, then start a fresh read-only walk).

## Save a run

A request to test a connected product includes saving the results and safe screenshots for that exact product and site when the connection permits uploads. Respect local-only, preview-only, ask-first, no-recording and read-only choices. If the folder is not connected, offer it once in plain words ("Do you want this run in RevealWhy? It keeps every run's verdicts, screenshots and findings, and shows what changed between releases. Connecting is a sign-in with a code.") and do not press.

1. **Preview:** `connect.mjs preview --run <run folder> [--replays <out>/replays] [--release <git sha or tag>]` lists exactly what would be sent. Look at the actual files for secrets, unrelated personal data, private messages and access links; remove unsafe evidence and preview again. Blurring is not a guarantee.
2. **Upload:** `connect.mjs upload --run <run folder> --yes` with the same options. It refuses a run that changed since its preview. It sends the result, the jobs, the findings, the screenshots the result points at and the replays; never `run.json`, logs, writes, stops or ids. Recordings go only with `--recordings` on both commands, when the owner asked to share them.
3. **Read it back:** `review_journey` with `check` set to the import ID (and `list_test_issues` / `get_test_issue`, following `next`); compare finding counts and give each job's link from the answer's `links`, and the check's page. If the answer was lost, check history before retrying; do not upload twice. An unavailable source is not zero findings.
4. **Later runs:** show the `diff` the upload prints (per job: fixed, newly broken, still broken, still done, got harder, got easier; a route walked for the first time is "new route"). Without an account, `connect.mjs diff --run <this run> --against <an earlier run>` compares the same way.

If the server refuses an upload, keep the files locally and check the grant as above.
