# AGENTS.md

This file provides guidance to agents when working with code in this repository.

## Project Identity

**InboxRake** (working name) — a private Google Apps Script web app for Gmail cleanup. All UI text is in Polish.

## Non-Obvious Architecture

- **Dual codebase**: [`PorzadekGmail.gs`](PorzadekGmail.gs) at root is the **source**. [`projekt-gmail/PorzadekGmail.gs`](projekt-gmail/PorzadekGmail.gs) is the **deployment copy** pushed via clasp. Always edit the root copy.
- **Single monolithic file**: ~2600 lines combining server GAS functions + embedded HTML/CSS/JS dashboard (no build step, no separate HTML files). The dashboard is a template literal in [`page_()`](PorzadekGmail.gs:789).
- **Deployment state** tracked in [`wdrozenie.json`](wdrozenie.json) (owner, scriptId, url).

## Critical Patterns (Discovered by Reading Code)

- **Custom Gmail API rate limiter**: [`reserve_()`](PorzadekGmail.gs:48) / [`withBudget_()`](PorzadekGmail.gs:65) enforce a rolling budget of 4600 units/minute across all dashboard tabs. Costs: 510/listing page, 40/trash, 20/triage, 5/attachment scan, 2/history query, 101/unsubscribe.
- **Custom DKIM verification**: Full RSA-SHA256 DKIM verification (~200 lines) for secure one-click unsubscribe — [`verifiedDkim_()`](PorzadekGmail.gs:416) through [`rsaSha256Verify_()`](PorzadekGmail.gs:401).
- **Safe state writes**: [`deploy.cjs`](deploy.cjs:15) writes to `.tmp` file then `renameSync` for atomic deployment metadata updates.
- **Message classification** [`classify_()`](PorzadekGmail.gs:201): Groups messages into categories (protected/triage/candidate/review) via regex patterns on subject and sender.
- **Protected messages**: Messages matching [`protectedSubject`](PorzadekGmail.gs:192) regex require a confirmation word ("delete" or "triage") before bulk action.

## Commands

Run `npm test` before and after refactoring. See [regression tests](tests/README.md) for setup and scope. Keep testing separate from deployment.

| Action | Command |
|--------|---------|
| First deploy | `Wdroz.cmd` (interactive — needs clasp login) |
| Update | `Aktualizuj.cmd` or `node aktualizuj.cjs` |
| Manual clasp push | `cd projekt-gmail && node ../node_modules/@google/clasp/build/src/index.js push --force` |

## Missing Infrastructure

- No linting, formatting, or type checking
- No CI/CD configuration
- Runtime dependency: `@google/clasp` 3.4.1. Browser tests use `@playwright/test`.
- Node.js >= 20 required