---
name: revealwhy-setup
description: "Set up or troubleshoot the RevealWhy plugin connection: start free from the conversation (start_free), or create a scoped API key, configure REVEALWHY_API_KEY and REVEALWHY_PROJECT_ID, verify the connection and the tracking snippet. Use when: RevealWhy not working, 401 or 403 from RevealWhy, connect RevealWhy, install tracking, no data yet, which project ID."
---

# RevealWhy setup

## 0. Check the existing connection

Call sign_in_status first. Reuse an approved connection to the requested product. Never ask for a project ID, key or server addresses in the plugin. For an existing account use sign_in with the requested site if no grant exists. Show the returned sign-in link and code immediately, then use sign_in_status with wait=true to detect approval without asking for a reply. For a new free account use start_free and start_free_status. Never start a second connection for the same product to resolve a browser or mail service limitation.

For saved journeys, continue with job-check. Only install tracking when the person wants real visitor analytics.

## 1. Account and tracking

Visitor analytics need the tracking snippet. If the site's code is in
this workspace, install it yourself with the `revealwhy-install` skill. Otherwise send them to
https://my.revealwhy.com to add their site (the dashboard calls it a **product**; the API and these tools call it a
project) and copy the snippet from **Settings → Tracking code** (or use the
Shopify / Webflow / WordPress connections under **Settings → Connections**).

## 2. Optional standalone MCP key

In RevealWhy: **Keys** (https://my.revealwhy.com/p/<product id>/keys) → **Make a key**, scopes **read:analytics** and **read:findings**
(add **write:findings** to report fixes and draft tests, goals and user tests, **run:synthetic** for the labelled
predictions, and **read:gaze** and **write:studies** to run eye-tracking studies).
The key starts with `rw_` and is shown once. Prefer this over the site's tracking key, which is public.

Never ask the user to paste the key into the chat; transcripts persist.

- **Standalone MCP server:** set the values in the shell profile or MCP config, never in chat:

```bash
export REVEALWHY_API_KEY="rw_..."
export REVEALWHY_PROJECT_ID="..."   # Settings → Tracking code → Project ID
```

Restart Claude Code after changing either.

## 3. Verify

Call `get_project_status`.
- `401` → key missing, mistyped or revoked.
- `403 … lacks the required scope` → recreate the key with both read scopes.
- `403 Access denied to this project` → the key belongs to a different project than REVEALWHY_PROJECT_ID.
- Healthy status but zero sessions → ask the user to open their live site with `?rw_debug=1` at the end of the
  address. A badge on the page names the reason: waiting for the consent call, the browser's privacy signal
  (Brave / DuckDuckGo send Global Privacy Control by default), an origin the project does not allow, or a wrong
  key. Visits show within a minute; pages and heatmaps ~30 min after a visit ends; findings after ~10 visits.

Self-hosted RevealWhy: also set `REVEALWHY_API_URL` (default `https://beta.revealwhy.com`).
