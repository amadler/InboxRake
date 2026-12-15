# InboxRake Architecture Depth Review

**Date:** 2026-12-15  
**File:** PorzadekGmail.gs (~2603 lines, single file)

---

## Current State

A single `PorzadekGmail.gs` file combining ~800 lines of server-side Google Apps Script logic with ~1800 lines of embedded HTML/CSS/JS dashboard (inside a template literal in `page_()`). No build step, no module system, no tests.

### Server Modules (entangled in one file)

| Module | Location | Lines | Description |
|--------|----------|-------|-------------|
| Rate Limiter | `reserve_()` (48), `withBudget_()` (65) | ~30 | Rolling budget of 4600 Gmail API units/min |
| Mail Reader | `readMessage_()` (15), `listMessages_()` (92) | ~95 | Fetch and parse Gmail messages |
| Classifier | `classify_()` (201), `normalizeSender_()` (194) | ~20 | Group messages by type (protected/triage/candidate/review) |
| Bulk Actions | `changeSelection()` (141), `changeGroup()` (134) | ~55 | Trash and Triage bulk operations |
| History Sync | `changeHistory()` (228), `readChanged()` (248) | ~30 | Track Gmail history for incremental sync |
| **DKIM Verification** | `verifiedDkim_()` (416) + helpers (263-459) | **~200** | RSA-SHA256 signature verification, DER parsing, DNS lookup |
| Unsubscribe Flow | `unsubscribeCandidates()` (552), `prepareUnsubscribe()` (632), `executeUnsubscribe()` (683) | ~190 | Two-phase unsubscribe protocol |
| Subscription Scanner | `scanSubscriptionPage()` (744) | ~45 | Discover mailing lists in Gmail |
| **Dashboard HTML** | `page_()` (789-2602) | **~1814** | Template literal containing all HTML/CSS/JS |

### Frontend (embedded in page_)

| Layer | Lines |
|-------|-------|
| HTML | ~50 lines (semantic structure, dialogs, navigation) |
| CSS | ~100 lines (inline in `<style>` tag) |
| JavaScript | ~800 lines (rendering, IndexedDB cache, event handlers, sync logic) |

---

## Candidate 1: DKIM Module Extraction 🔴 Strong

**Files:** `PorzadekGmail.gs` lines 263-459 (`unfold_` through `rsaSha256Verify_`) + line 416 (`verifiedDkim_`)  
**Lines:** ~197 lines of dense cryptographic code

### Problem
This is a complete RSA-SHA256 DKIM signature verifier — DER parsing, BigInt modular exponentiation, canonicalization, DNS TXT lookup — sitting inline in a Gmail cleanup script. It has **zero dependencies** on other InboxRake code, only consuming standard GAS services (`UrlFetchApp`, `Utilities`). Its presence here makes the file harder to navigate, and any future change to DKIM logic risks touching unrelated code. The module is **shallow**: to use it, you must understand its internals because there's no clear seam separating its public API from its implementation details.

The **deletion test** confirms this: deleting this code would only move complexity to the unsubscribe module — it doesn't reduce overall system complexity.

### Solution
Extract to `dkim.gs` with a single exported function `verifiedDkim_(message, senderDomain, required, endpointHost)`. Internal helpers (`unfold_`, `tags_`, `decode64_`, `rsaKey_`, `rsaSha256Verify_`, `der_`, etc.) become module-private (convention: `_` prefix).

### Benefits
- **Locality**: All DKIM code in one place, not mixed with mail reading
- **Leverage**: One clear interface, testable in isolation
- **Seam**: The interface `verifiedDkim_()` is already a seam — just formalize it with a file boundary
- **Risk-free extraction**: DKIM has zero coupling to other InboxRake modules

### Before:
```
PorzadekGmail.gs
  unfold_
  tags_
  decode64_
  binary_
  sha256_
  hex_
  parseRaw_
  canonicalHeader_
  canonicalBody_
  isDomain_
  underDomain_
  lookupDns_
  dkimKey_
  der_
  rsaKey_
  rsaSha256Verify_
  verifiedDkim_
  ...
  sendUnsubscribeMail_
```

### After:
```
dkim.gs
  [private] unfold_, tags_, decode64_, ...
  export verifiedDkim_

PorzadekGmail.gs
  // (imports from dkim.gs — files share global scope in GAS)
```

---

## Candidate 2: Dashboard Frontend → Separate File 🔴 Strong

**Files:** `PorzadekGmail.gs` lines 789-2602 (`page_()` function containing the template literal)  
**Lines:** ~1814 lines of embedded HTML/CSS/JS

### Problem
The entire dashboard is a template literal inside a GAS function. This means:
- No syntax highlighting for HTML/JS/CSS in the GAS editor
- Cannot edit HTML/JS/CSS with proper tooling (Prettier, ESLint)
- Every edit requires touching a ~2600-line file, risking accidental changes to unrelated server logic
- The file has a massive surface area with low locality

### Solution
Extract HTML, CSS, and JS into separate files (`dashboard.html`, `dashboard.css`, `dashboard.js`) and concatenate them at deploy time. The `page_()` function becomes a simple template that reads these files and replaces placeholders.

> **Note:** GAS does support `HtmlService.createHtmlOutputFromFile('dashboard')` for separate HTML files, but JS/CSS must be inlined. Alternative: extend `deploy.cjs`/`aktualizuj.cjs` to inline CSS/JS from separate source files into the template at push time.

### Benefits
- **Locality**: CSS changes touch only CSS, JS changes touch only JS
- **Tooling**: Proper syntax highlighting, linting, formatting
- **Diff clarity**: Git history shows which layer changed
- **Seam**: Could eventually switch to a real build step

---

## Candidate 3: Unsubscribe Flow Module 🟡 Worth exploring

**Files:** `PorzadekGmail.gs` lines 461-741 (scattered across 3 sections)  
**Lines:** ~330 lines

### Problem
The unsubscribe flow is split across three separate locations:
- **Header parsing** (lines 461-531): `unsubscribeHeaders_`, `parseMailto_`, `httpsDestination_`, `mailboxAddress_`
- **Candidate discovery** (lines 552-589): `unsubscribeCandidates`
- **Two-phase execution** (lines 632-741): `prepareUnsubscribe`, `executeUnsubscribe`
- **Subscription scanning** (lines 743-786): `scanSubscriptionPage`

The DKIM module (lines 263-459) is wedged between the header parsing and the execution code. Understanding the full unsubscribe flow requires jumping across these sections.

### Solution
Extract into `unsubscribe.gs` containing all unsubscribe-domain functions. The two-phase protocol (`prepareUnsubscribe` → `executeUnsubscribe`) becomes the public interface, with a **receipt repository** seam for the PropertiesService persistence. The DKIM module (now `dkim.gs`) becomes a dependency.

### Benefits
- **Locality**: All unsubscribe code in one place
- **Leverage**: Single module with clear two-phase API
- **Seam**: Receipt persistence behind an adapter — could switch from PropertiesService to CacheService or a test mock
- **Deletion test**: Deleting `unsubscribe.gs` removes an entire feature, not fragments

---

## Candidate 4: Rate Budget Adapter 🟡 Worth exploring

**Files:** `PorzadekGmail.gs` lines 46-75 (`reserve_`, `withBudget_`)  
**Lines:** ~30 lines, referenced by 12 call sites

### Problem
The rate limiter is 30 lines, but its interface leaks implementation details. Every caller must know the unit cost (510, 40, 20, 5, 2, 101) and pass it explicitly. Budget unit costs are scattered across call sites as magic numbers.

### Solution
Extract to `budget.gs`. Define named constants for each operation type:

```js
const Op = {
  LIST_PAGE: 510,
  TRASH_BATCH: 40,
  TRIAGE_BATCH: 20,
  ATTACHMENT_SCAN: 5,
  HISTORY_QUERY: 2,
  UNSUBSCRIBE: 101,
  OVERHEAD: 60
};
```

Interface: `withBudget(operation, action)` where `operation` is an enum.

---

## Candidate 5: Mail Reading & Classification Module 🟡 Worth exploring

**Files:** `PorzadekGmail.gs` lines 15-44, 85-256

### Problem — Duplication detected!
The `classify_()` server function (line 201) and the `classify()` frontend function (line 1044) are **identical**. Changes to classification rules must be kept in sync manually. The `protectedSubject` regex is also duplicated at line 192 (server) and line 1035 (frontend).

### Solution
Extract `mail.gs` containing message reading, sender normalization, and classification. Classification rules become configuration-driven. Consider whether the frontend `classify()` can call the server instead of duplicating logic.

---

## Candidate 6: Constants & Configuration ⚪ Speculative

Scattered values:
- `protectedSubject` regex — **duplicated** in server AND frontend
- Budget costs — 12+ scattered magic numbers
- UI strings in Polish — scattered throughout
- Query templates — e.g., `'-in:sent -in:drafts -in:trash -in:spam'`

Extract `config.gs` with all shared constants, regex patterns, and query templates.

---

## Top Recommendation

### Order of implementation:

1. **DKIM Module Extraction** (Candidate 1) — Start here
   - Completely self-contained, zero coupling
   - Immediate win: reduce monolith by ~200 lines with zero risk
   - Creates precedent for the file-splitting strategy

2. **Frontend/Backend Separation** (Candidate 2) — Next
   - Template literal is ~70% of the file
   - Unblocks proper tooling
   - Extend deploy script to concatenate at push time

3. **Unsubscribe Module** (Candidate 3)
   - Builds on extracted DKIM module as dependency
   - Consolidates scattered domain logic

This order maximizes **locality gain per unit of risk**: start with safe extraction, follow with the highest-impact change, then consolidate the domain.

---

## GAS Constraints

- Google Apps Script has **no native module system** — all files share global scope
- Files are **loaded in alphabetical order** — use prefixes like `aa_dkim.gs` for dependency ordering
- Private-by-convention: prefix internal functions with `_`
- The deploy script can concatenate files into a single deployment copy

### Proposed Directory Structure

```
InboxRake/
  PorzadekGmail.gs          # Entry point, doGet, thin coordination
  dkim.gs                    # DKIM verification (extracted)
  budget.gs                  # Rate limiter (extracted)
  mail.gs                    # Message reading & classification
  unsubscribe.gs             # Unsubscribe flow (extracted)
  config.gs                  # Constants & configuration
  page.gs                    # Dashboard HTML template (thin wrapper)
  src/
    dashboard.html           # HTML template
    dashboard.js             # Frontend JS
    dashboard.css            # Frontend CSS
  deploy.cjs                 # Concatenation & deployment
  aktualizuj.cjs             # Update script
  appsscript.json            # Manifest
  ARCHITECTURE.md
  DEPLOYMENT.md
  AGENTS.md
```

---

**Which of these candidates would you like to explore further?** I recommend starting with **Candidate 1 (DKIM Module)** as it's the safest, highest-impact extraction.