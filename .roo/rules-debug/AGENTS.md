# AGENTS.md (Debug Mode)

This file provides guidance to agents when working with code in this repository.

## Debug Rules (Non-Obvious Only)

- **Gmail API quota exhaustion is the most common failure**: [`withBudget_()`](PorzadekGmail.gs:65) returns `{wait: N}` when budget is exceeded (returns ms to wait). The client polls with `setTimeout(wait)`. If the budget never recovers, operations stall silently.
- **Rate limit errors (429) from Gmail API are caught but rethrown** in [`unsubscribeCandidates()`](PorzadekGmail.gs:582) and [`prepareUnsubscribe()`](PorzadekGmail.gs:646). Other errors (404) are silently swallowed — check `isNotFound_()` logic at [`isNotFound_()`](PorzadekGmail.gs:224).
- **Deployment failures**: Check [`wdrozenie.json`](wdrozenie.json) matches [`projekt-gmail/.clasp.json`](projekt-gmail/.clasp.json) scriptId. Mismatch causes update to fail at [`aktualizuj.cjs:33`](aktualizuj.cjs:33).
- **No server-side logging exists** — Apps Script `console.log()` is available but not used. Debug by adding `console.log()` calls before deploying.
- **Caching layer can cause stale data**: [`CacheService.getUserCache()`](PorzadekGmail.gs:574) is used for unsubscribe job tokens (30-min TTL). [`PropertiesService.getUserProperties()`](PorzadekGmail.gs:49) persists budget state, receipts, and mailbox account — stale properties can cause odd behavior.
- **Atomic write for deployment metadata**: [`deploy.cjs`](deploy.cjs:15-19) writes to `.tmp` then renames — if deployment crashes between writes, state file may be incomplete.
- **`clasp push --force` overwrites the remote** — there is no git-like sync. Local changes are the source of truth.
- **Browser dev tools** are available in the dashboard, but GAS functions run server-side and can only be debugged via `console.log` output in the Apps Script editor's execution log.