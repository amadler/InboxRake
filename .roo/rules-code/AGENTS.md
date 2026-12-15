# AGENTS.md (Code Mode)

This file provides guidance to agents when working with code in this repository.

## Coding Rules (Non-Obvious Only)

- **Edit the root source only**: [`PorzadekGmail.gs`](PorzadekGmail.gs) is the source; [`projekt-gmail/PorzadekGmail.gs`](projekt-gmail/PorzadekGmail.gs) is the deployment copy. Do NOT edit the deployment copy directly.
- **Dashboard is embedded HTML**: The entire frontend (HTML/CSS/JS) is a template literal in [`page_()`](PorzadekGmail.gs:789). There are no separate `.html` files. Any UI change goes inside this function.
- **Client-side JS uses backtick-delimited template literals inside the GAS template literal** — escape backslashes and backticks with double escaping (`\\` for `\`, `\` for `` ` `` in the server template literal).
- **GAS naming convention**: Private functions use trailing underscore (`readMessage_`, `withBudget_`, `classify_`). Public server functions (called from client) do NOT have underscore.
- **No test files exist** — any new code cannot rely on a test suite for verification.
- **Error messages in Polish** — all user-facing errors use Polish strings.
- **Gmail API quota is the primary constraint** — every new API call must go through [`withBudget_()`](PorzadekGmail.gs:65) with an appropriate unit cost.
- **`changeSelection()` is the only bulk action entry point** — it handles both trash and triage, with validation, deduplication, and protected message confirmation built in.
- **No package.json scripts** — use batch files or direct `node` commands for deployment.