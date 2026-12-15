# AGENTS.md (Architect Mode)

This file provides guidance to agents when working with code in this repository.

## Architecture Constraints (Non-Obvious Only)

- **Monolithic constraint**: The entire app is a single Google Apps Script file (~2600 lines). There is no module system, no build step, no bundler. The frontend (HTML/CSS/JS) is embedded inside the server code. Any architectural change must work within GAS's limitations (6-min execution timeout, 50MB memory, no npm imports).
- **Gmail API is the sole data source**: There is no server-side database. All state is either fetched live from Gmail API or cached in [`PropertiesService`](PorzadekGmail.gs:49) / [`CacheService`](PorzadekGmail.gs:574) (key-value stores only — no IndexedDB despite ARCHITECTURE.md mentioning it).
- **Rate budget is the primary architectural constraint**: The custom budget system ([`reserve_()`](PorzadekGmail.gs:48)) enforces 4600 Gmail API units/minute. Any new feature that adds Gmail API calls must be designed within this budget and register its unit costs in the budget system.
- **Two-phase unsubscribe architecture**: Unsubscribe uses a unique token pattern — [`prepareUnsubscribe()`](PorzadekGmail.gs:632) creates a server-side plan (stored in cache), then [`executeUnsubscribe()`](PorzadekGmail.gs:683) consumes it. This prevents replay and allows the user to review before executing.
- **`changeSelection()` is the sole bulk action entry point**: All bulk trash/triage operations go through this single function at [`changeSelection()`](PorzadekGmail.gs:141). It handles validation, deduplication, protected-message confirmation, and budget allocation. Adding a new bulk action type would require extending this function.
- **No testing infrastructure**: There are zero test files and no test runner. [`ARCHITECTURE.md`](ARCHITECTURE.md) mentions a future regression suite (R5), but it does not exist yet.
- **Deployment lock-in**: Once deployed, the deployment ID must stay the same across updates (see [`DEPLOYMENT.md`](DEPLOYMENT.md) line 4). The update script at [`aktualizuj.cjs`](aktualizuj.cjs:55) validates the deployment ID matches before pushing.
- **GAS V8 runtime**: The project uses [`runtimeVersion: "V8"`](appsscript.json:6) which supports modern JavaScript (ES6+ including `BigInt`, arrow functions, `Set`, `Map`). Any code must be compatible with the V8 engine.
- **Security model**: The app uses [`access: "MYSELF"`](appsscript.json:11) and [`executeAs: "USER_DEPLOYING"`](appsscript.json:11) — all Gmail API calls run as the deploying user. OAuth scopes are [`gmail.modify`](appsscript.json:8) (read+write) and [`script.external_request`](appsscript.json:9) (HTTP fetch for unsubscribe).