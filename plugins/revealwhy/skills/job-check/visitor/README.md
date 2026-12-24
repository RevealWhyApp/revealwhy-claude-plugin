# visitor/ · what makes the blind visitor a person

Rules the driver enforces and measures. No model is called from here, and nothing here chooses the visitor's way.

| File | What |
|---|---|
| `patience.mjs` | The patience budget: four measures (`screensSearching`, `wrongDoors`, `noProgress`, `secondsWaited`), each with an `ease` and a `limit`, from a named profile. Past ease a done walk is done with a struggle. At the limit the driver ends the walk as the person's give-up. |
| `seen.mjs` | One probe in the page: the visible, uncovered words and controls. Prominence order, the load of a step, and the controls that competed for a choice. |
| `realism.mjs` | The driver's two hooks (`before`, `after`) and the fields it adds to the action log. Writes `<walk>/patience.json`. |
| `realism-result.mjs` | What `connect.mjs result` calls: the verdict the record allows, `patience`, `way`, and each step's `load`, `candidates`, `firstLook`, `attention`. |
| `people.mjs` | Who each visitor of a journey is within its role: one line for the prompt, recorded on the run. |
| `attention-local.mjs` | The repository's attention model, asked on this machine only. |

## Rules worth knowing

- **Progress is what a person sees change.** A new screen, or a new part of the same page in view (an anchor link on a one-page site). Scrolling is a search, not a failed try.
- **Reading is not searching.** A scroll whose stated reason is reading, and which brings text into view that had not been seen on that screen, counts at a quarter of its distance (`READING_SHARE`, an assumption); `screensRead` holds the whole distance.
- **One clock.** A press is timed from the press itself, without the driver's own scroll to the control. `waited {seconds, beyond}` is on the log line, and the same numbers are in `patience.json` (`waits`).
- **A wrong door** is a screen left with nothing done there: by going back (Back, a link or the address), or by the next entry of a menu that was already on the screen before. Sending a form is something done, also when the form comes back refused.
- **Reaching ends the search.** When the visitor presses something that is on the screen, a search past the limit is not a give-up: the press goes, and the distance is recorded as the difficulty.
- **The visible area is the phone's screen**, not the page's layout: on a page wider than the screen only what is in view is given.
- **Done-when words count when they are in view.** The driver's record of the done-when words reads the same visible words the visitor is given: words below the fold are neither "there at the start" nor seen until the visitor scrolls to them.
- **Keys are the device's.** A phone and a tablet have no End, Home or Page keys. On a computer the distance such a key (or Space, or an arrow) moves the page is scrolling, like any other.
- **A swipe moves what the finger moves**, a scroll moves the view. A move sideways costs the distance it went sideways.
- **Probes are not the person.** An action marked `"probe": true`, and everything after the driver saw the journey done, is not counted.
- **A give-up says what was hidden.** Controls a fixed layer covered on that screen are recorded (`gaveUp.covered`) and named in the reason.
- **A done the visitor believed in** while the driver never saw the success is not done (`believedDone`), on one observation.

## Settings

| Setting | Meaning |
|---|---|
| `JC_PATIENCE` | A profile name (`impatient`, `typical`, `patient`), or JSON such as `{"profile":"patient","screensSearching":{"limit":8}}`. Empty: `typical`. Something unreadable falls back to the default and says so in the record. |
| `<repo>/.job-check/patience.json` | The owner's choice per role: `{"default": "typical", "roles": {"Editor": "patient", "Guest": "impatient"}}`, the same shape as the product's `visitorPatience` setting. It wins over the product's where it says something; a role's choice comes before a default. `node visitor/patience.mjs --role "<role>" --device phone` prints the `JC_PATIENCE` value for it. |
| `visitorPatience` in `<repo>/.job-check/jobs.json` | The product's own setting `{default, roles?}`, kept beside the journey list by `connect.mjs jobs pull` and `connect.mjs journeys`. Roles are named by id. |
| `JC_REALISM=off` | The driver answers as it did before these rules, for comparing. No `patience.json` is written. |
| `JC_ATTENTION_PROVIDER=local`, `JC_ATTENTION_URL=http://127.0.0.1:8090` | Score each choosing step with the model started on this machine (`cd attention-service && python3 -m rwattn.service`). Only a loopback address is accepted. |

## The three profiles

A product names how patient its users are. `typical` is the default.

| Profile | Screens searching | Wrong doors | No progress | Seconds waited (beyond the first 2) |
|---|---|---|---|---|
| `impatient` | easy to 0.5, gives up at 1.5 | 0, 2 | 1, 3 | 1, 3 |
| `typical` | 1, 3 | 1, 3 | 2, 5 | 3, 10 |
| `patient` | 2, 6 | 2, 5 | 3, 8 | 8, 30 |

On the assistant route the waiting is 30 and 120 whatever the profile. Where each number comes from, and which are assumptions, is in `docs/handoff/pilot/fixers-2026-12-21/patience-research.md`. The waiting numbers rest on published studies; the others are anchored on reading data or are assumptions, to be replaced by where recorded visitors and study participants really stop.

## Tests

`node --test visitor/*.test.mjs` from the job-check folder. `realism.walk.test.mjs` and `practice.walk.test.mjs` start the real driver in a browser (the second one on `practice-app/`, started locally) and are skipped where Playwright is not installed.
