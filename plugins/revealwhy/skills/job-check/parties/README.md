# A scenario with several parties

For a request like "an operator asks a hotel for details, the hotel passes one section to a colleague, and the operator reads the reply: I want this to work". The owner describes it once and says yes once. You configure nothing by hand.

## 1. Is the machine ready

`node doctor.mjs --site <address>` answers one line. Green: go on. Otherwise do the one action it names.

## 2. Write the description down

Turn the owner's words into `scenario.json` (the shape is at the top of `scenario.mjs`):

- `roles`: each kind of person, in the owner's words.
- `legs`: what each one comes to do, in order. `goal` in that person's words; `done_when`: words on the screen only after success.
- a leg that receives something: `after` (the leg that sends it) and `receives` (`gives`: invite, link, record or text; `what`; `by`: mailbox or screen).
- conditions (an existing or a new hotel, direct or delegated) are `variants` of the one scenario: `without` leaves legs out, `with` changes a leg's words.
- `mailbox_page`, when the product or its staging mail catcher has a page that shows a test address's mail.

Ask the owner only what the description does not say and a walk needs.

## 3. Prepare: one question

`node scenario.mjs prepare --scenario scenario.json --dir <product folder>`

It answers with the one question for the owner and `creates`: every account, mailbox and folder the run will make. Show both. On yes, run it again with `--yes`. A later run of the same product asks nothing.

- Each role gets a stored test account when the product file names one that is there. Otherwise the run signs it up as `<role>-1-<run>@test.revealwhy.com`, which is also its run mailbox. Each variant has its own people.
- `missing` lists one missing thing and one action per entry. Say them once. Everything that does not need them carries on.
- Never ask for a password, an address, a port, a role id or an environment variable. They are in the plan.

## 4. Walk each variant

For each leg, in the order the answers give:

1. `node chain.mjs begin --plan <plan> --variant <id> --leg <id>` starts that role's browser and returns the `brief` and the visitor's `curl` command.
2. Give a fresh `job-check-visitor` the brief and the command, nothing else: not the done-when words, not another role's steps, not earlier results.
3. When it stops: `node chain.mjs end --plan <plan> --variant <id> --leg <id>`, with `--understood yes|no` from what the visitor said it understood, `--difficulty "<why>"` when it struggled, or `--refused "<the driver's words>"` when the driver stopped it. The answer says whether the leg is finished, what happened to each handover, and the next leg.

A finished side starts the next side. Do not wait for a handover and do not ask the owner. If what was sent is not there, the receiving visitor still does its part: that is the result, "lost in the handover".

`node chain.mjs finish --plan <plan> --variant <id>` stops the browsers and saves the story.

## 5. Say what happened

`node chain.mjs compare --plan <plan>` gives one row per variant; never add them. For a chain that broke, open on `brokeAt`: who sent, who should have received, both screens (`sent.frame`, `received.frame`), the seconds between, and which of arrived, finished, understood failed. Arrived, finished and understood are three answers. Could not tell always carries its reason.

## What never changes

The driver refuses to pay, to send to anyone who is not a tester, to change what the walk did not create, and to show an account. When it refuses, pass its words to `end --refused`: the refusal is the answer.
