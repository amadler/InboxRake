# AGENTS.md (Ask Mode)

This file provides guidance to agents when working with code in this repository.

## Documentation Context (Non-Obvious Only)

- **Counterintuitive layout**: The entire frontend (HTML, CSS, JS) is inside a single [`page_()`](PorzadekGmail.gs:789) template literal in the GAS file — there are NO separate HTML files despite the dashboard being a full web app.
- **"Source" vs "Deployment" copy confusion**: Root [`PorzadekGmail.gs`](PorzadekGmail.gs) is the editable source; [`projekt-gmail/PorzadekGmail.gs`](projekt-gmail/PorzadekGmail.gs) is a deployment copy that should never be directly edited.
- **Two deployment scripts do different things**: [`Wdroz.cmd`](Wdroz.cmd) runs the full interactive installer (creates GAS project, deploys first time). [`Aktualizuj.cmd`](Aktualizuj.cmd) runs the update script (pushes code changes to existing deployment).
- **Polish-only project**: All UI strings, error messages, comments, and deployment output are in Polish despite the codebase being hosted in an English-named project (InboxRake).
- **No standard project documentation exists** — no README.md, no CONTRIBUTING.md. What exists are `ARCHITECTURE.md`, `DEPLOYMENT.md`, `INSTALACJA.md` (Polish install guide), and `README.txt` (just a redirect to Google Drive).
- **Deployment is per-user**: The app is deployed as private ("Tylko ja") — each user creates their own instance. There's no multi-tenant deployment.
- **`ARCHITECTURE.md` describes planned/future state**, not necessarily current code. The mention of "IndexedDB", "Demo stub", "English release" are aspirational targets, not yet implemented.