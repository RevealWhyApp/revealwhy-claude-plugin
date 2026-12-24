# Set up: the browser, the product file, test accounts, the driver

`<this folder>` is the job-check skill folder (the one that holds `driver.mjs`).

## Is this machine ready

`node <this folder>/parties/doctor.mjs [--site <address>]` answers one line: ready, or the one thing to fix and its one action (Node, the browser starting, the guard, the proxy, the sign-in). Run it first; the step below installs what it names.

## One setup step

Run `node <this folder>/setup.mjs --product <the product folder>` and show the user what it says:
- Node 18 or newer;
- the browser: Playwright and Chromium in `~/.job-check/browser`, outside any repository. If missing, ask the user; on yes run it again with `--yes` (about 150 MB). `JC_CHROMIUM=<path>` uses a Chromium that is already installed;
- the guard: if the plugin was installed in this session, ask the user to restart Claude Code once;
- the account variables the product file names: set or missing (names only).

Start every driver from the browser folder it names. Behind a managed HTTP(S) proxy without embedded credentials, `JC_USE_ENV_PROXY=1` opts into `HTTPS_PROXY`; use a current Node.js and a trusted environment certificate.

**The guard.** It loads when Claude Code starts. Use the `Read` tool on `<your home folder>/.job-check/guard-check.account` (the file does not exist; you write nothing). The answer "the test account file is read only by the browser driver" means the guard is live. "Does not exist" means it is not: ask the user to restart Claude Code, and until then use no real test account (look only, signed out). Check that the `job-check-visitor` agent is in the Agent tool's list. The guard (`scripts/visitor-guard.mjs`) lets a visitor run only the driver's `curl` command and read only `.png` files of a run folder, and lets nobody read `~/.job-check/*.account`. Without the plugin these limits rest on the prompts alone.

## The product settings file

`<the product folder>/.job-check/product.json` keeps the answers below, so a later run asks nothing. A product with no repository here gets a folder the user names, such as `~/revealwhy-tests/<product>/`.

- Check it: `node <this folder>/product.mjs check --dir <the product folder>`.
- When it is there, take a role's driver settings from `node <this folder>/product.mjs env --dir <the product folder> --role <role> --only`. Its "start" value begins the driver's command line: `env -i` with these settings and only this product's account variables, passed by name.
- When it is missing, ask the questions below and write it: `node <this folder>/product.mjs init --dir <the product folder> --site <url> [--mode act --act-origins …] [--signin-origins …] --role <role>=<USER_VAR>:<PASS_VAR> (or <role>=account:<label>) [--test-addresses …] [--jobs jobs.yaml]`. It holds settings and the names of account variables, and refuses a value.

**Ask the user, in plain chat:** the product's address(es); which one, if any, the visitor may act on (default: none, look only); whether that copy's mail, SMS and payments are test-only; test inboxes or phone numbers sends may go to (none means nothing is sent); other origins the product uses, such as an API host or a sign-in service (also found in the code and in the driver's `stops.jsonl` after a first look-only try).

## Test accounts, one per role

The driver reads each account itself; you pass a name.
- **Where the environment holds the account** (a cloud session): the user puts the user name and password in two environment variables. Pass their names: `JC_ACCOUNT_ENV=APP_TEST_EDITOR_EMAIL:APP_TEST_EDITOR_PASSWORD`.
- **On the user's own machine:** the user stores it themselves, in their own terminal, encrypted, under a label:
  ```
  cd <playwright folder> && node <this folder>/driver.mjs --store-account editor
  ```
  Pass the label: `JC_ACCOUNT=editor`. (`JC_SECRET_FILE=<path>` works for a file elsewhere; a path under `.job-check` is refused by the guard.)
- **No sign-in** (a public product): nothing is needed.
- **The product's own sign-in service** (Auth0, Okta, Cognito, Clerk, Firebase Auth, Supabase Auth, Azure AD B2C and similar) is recognised by its host. On a custom domain add it to `JC_SIGNIN_ORIGINS`; if the start page sends the browser to an unknown host, the first answer names the origin to add. Ask the user before adding it.
- **Sign-in through Google or another outside personal account** cannot be walked: could not tell.

## Start the driver

**Start the driver** with `run_in_background`:
```
cd <playwright folder> && JC_START=<home or landing page> JC_MODE=<look|act> \
JC_ACT_ORIGINS=<the origins named for acting, the API host too; act mode only> JC_ORIGINS=<other product origins> \
JC_SIGNIN_ORIGINS=<sign-in service> JC_ACCOUNT_ENV=<USER_VAR:PASSWORD_VAR> (or JC_ACCOUNT=<label>) JC_TEST_ADDRESSES=<test inboxes> \
JC_DONE_WHEN='<the journey done_when list as JSON: ["Task saved"]>' \
[JC_RECORD=1] [JC_NO_SEND=1 if the copy's mail is real] [JC_DEVICE=phone|tablet] [JC_VIEWPORT=1440x900] JC_MAX_STEPS=40 \
JC_PORT=<7391, one per driver> JC_OUT=<out>/runs/<date>/<J3-menus> JC_ROUTE=<menus|help|assistant> \
JC_RUN_DIR=<out>/runs/<date>/run-<run id> node <this folder>/driver.mjs
```
With a product file, its "start" value replaces the settings it gives.

- `JC_DONE_WHEN` goes to the driver only. It records, per step, which of those words are on the screen; no answer carries them.
- `JC_RUN_DIR`: one folder per run, the same for every driver of that run. Make the run id once (`date +%H%M%S`-`openssl rand -hex 3`).
- Read the output until `{"ready":true,"token":"…","port":…}` (a busy port moves to the next free one: use the `port` it prints). It also gives `build` (the build mark), the sign-in services it went through and the first screen. `"interruption":"site_unreachable"` means the site did not answer: start no visitor. A first screen with `stoppedByGuard` (an unknown sign-in host, say) is dealt with before any visitor starts. `{"ready":false,…}` names its reason.
- Drive it with `curl -s -H 'x-jc: <token>' 127.0.0.1:<port>/do -d '<json>'`. Stop it with `{"action":"stop"}`: the answer counts writes and stops and gives `walk` (the interruption code if any, the build marks, the measured viewport). Always stop a driver through this action, so the walk's end is on record.
- In act mode list the app's API host in `JC_ACT_ORIGINS` too. If stop warns that act mode made no writes, check that first.
- The screen is a 1366×768 laptop by default; `JC_VIEWPORT=<width>x<height>` chooses another; `JC_DEVICE=phone` is 390×844. Screenshots are the visible screen only.
- A file `<out>/STOP` or `kill -USR1 <driver pid>` refuses every further write.

## Act mode settings

- **What the walk may do in act mode.** On the origins the owner named, signed in with the owner's test account or one the run signed up, the walk creates, edits records that were already there and sends to test addresses with no list to write. Each write is in `writes.jsonl` and counted at stop. `JC_ISOLATED=0` brings back the old per-record firewall, where creates need `JC_ACT_CREATE` (in a product file: `act_create`), edits of existing records `JC_EDIT_EXISTING`, and children of existing containers `JC_PARENT_TYPES`. `JC_BASE_PATH=/rest/app` for collections under a prefix other than `api` and `v1`.
- **Test addresses.** Every `@test.revealwhy.com` address is a test address; `JC_TEST_ADDRESSES` adds the product's own.
- **Our session.** After the driver's `signin`, the cookies and tokens that sign-in set mark our session. In act mode a write without one is refused, and a session that changes hands stops writes until our own sign-in again. The start and stop answers carry a `header`: the account's label, the act origins and each switch.
- **Editing existing records** goes and is logged. Deleting one is refused (`harm: data`).
- **Look mode reads.** A POST that only reads goes (export, download, search, query, metrics, render, preview, count, lookup, stats, run, or a GraphQL query). Another read-only POST the owner can name: `JC_LOOK_ALLOW_POST=/api/path,…`; the same list lets a calculation on an existing record go in act mode. Ask the owner first: a calculation may store its result. A question to the product's own assistant goes in look mode too (`JC_LOOK_ASSISTANT=0` turns it off).
- **Signing up test accounts.** In act mode `{"action":"signup","role":"hotel"}` fills the product's own sign-up form as `hotel-1-<run>@test.revealwhy.com` and signs in, with no switch to set (`JC_SIGNUP=0` turns it off; `JC_RUN_DIR` shares the run's accounts between several drivers). A captcha, a phone, a card or an ID document stops it (`couldNotPass`). At most `JC_MAX_ACCOUNTS` (4) a run.
- **The account scope.** This is the default in act mode. Every write goes and is logged except the four harms: moving money (payments, plan and membership changes); messages to real people (anyone who is not a test address, sales requests); deleting a record the run did not make; passwords, keys, tokens and the account's own sign-in. Each refusal carries `harm`. Creates are capped at `JC_MAX_CREATES` (100). Report a refusal as the driver words it.
- **Switches (all off).** `JC_ALLOW=real_sends,publish,broadcast,shared_account`; `JC_ALLOW_BY=<the owner's label>` is optional and logged. Each use is logged in `switches.jsonl` with real recipients masked. `JC_SEND_DOMAINS` keeps real sends to those domains (at most `JC_MAX_REAL_SENDS`, 3); `publish` and `broadcast` lift only on records this run made. What was sent is listed as "sent, cannot be undone".
- **Cleanup.** At `stop` in act mode the driver deletes what the run made, newest first, at exactly the recorded address, and only what it can prove is the run's; the rest goes on the owner's list in the stop answer (`cleanup`). Accounts the run signed up are deleted only through the owner's setting `JC_ACCOUNT_DELETE="DELETE /api/me"`. After a crash: `node <this folder>/cleanup.mjs --out <the driver's JC_OUT>`.

The README beside the plugin describes each rule of the driver in full.
