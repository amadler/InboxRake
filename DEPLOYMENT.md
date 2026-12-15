# InboxRake release and deployment

InboxRake is the working name. The first release distributes a Gmail cleanup dashboard that each user deploys privately on their own Google account.

## Release sequence

1. **Set the baseline.** Reconcile the latest complete production package with subsequent fixes, including the counter fix if it is newer. Record the revision and included changes. Keep source, manifest, installer, updater, and release ZIP on that revision.
2. **Make the release English throughout.** Cover all app-owned UI, Gmail labels, confirmations, progress, errors, installer output, public filenames, docs, demo, and GitHub content. Include empty, loading, and partial-success states. Preserve access to existing Triage mail and compatibility with legacy deployment metadata when renaming. Leave Gmail user content and Google-managed screens in their original language.
3. **Prepare the README and ZIP.** Put both setup paths, requirements, update instructions, and direct links in README.md or link to this guide. Share a complete, versioned install ZIP on GitHub Releases. Exclude tokens, local clasp state, deployment metadata, private URLs, and mailbox exports from the package and Git history.
4. **Set up GitHub.** Create the repository with a short description, the approved license, and screenshots captured from fake data. Enable Issues and connect a GitHub Projects board with Backlog, Ready, In Progress, Review, and Done. Add the issues below to the first release milestone.
5. **Build the landing page.** Use a product screenshot, a short benefit-led intro, and these actions: **Try the demo**, **Download ZIP**, and **View on GitHub**. Lead with “Clean up your Gmail in batches.” Follow with “Group messages by sender, preview bulk actions, and clear newsletters and large emails with fewer clicks.” Link the ZIP to the release asset. Show sample senders, protected mail, bulk cleanup, and subscription results in the interactive demo. Use fictional data and a small stub at the dashboard boundary. Demo actions affect only demo state. Offer a reset. The demo runs without Google login, Gmail API calls, outgoing messages, or unsubscribe requests.
6. **Verify the release.** Complete R5 and record the outcomes. Confirm the final name, license, GitHub owner, and publishing destination with the maintainer if still open. Tag the reviewed revision and publish the agreed release and landing page. Check all three links in a signed-out browser.

## Browser setup

Requires a Google account with Gmail and permission to deploy a private Apps Script web app.

1. Download and extract the release ZIP. Open [Apps Script](https://script.google.com/home) and select **New project**.
2. Paste the supplied script source into the project. Under **Project Settings**, enable display of the appsscript.json manifest, then replace it with the supplied manifest. Verify the Gmail advanced service appears under **Services**.
3. Select **Deploy → New deployment → Web app**. Set execution to **Me** and access to **Only myself**. Deploy and review the Google authorization prompt.
4. Open the deployment URL using the same Google account and save the URL.
5. For an update, replace the source and manifest in the existing project. Under **Deploy → Manage deployments**, edit that deployment, select **New version**, and deploy. Open the same URL and review any new permissions when prompted.

## Windows setup

Requires Windows, a Google account with Gmail, a supported Node.js version, and npm in PATH. State the tested Node.js versions in the final README and link to [Node.js downloads](https://nodejs.org/en/download).

1. Download the release ZIP and extract it to a new directory.
2. Enable **Google Apps Script API** in [Apps Script settings](https://script.google.com/home/usersettings).
3. Run the supplied installer, planned as Install.cmd. Confirm that clasp is using the intended Google account. If it shows another account, cancel and follow the README account-switch instructions.
4. Open the URL printed by the installer and approve the requested permissions on the same account.
5. For an update, follow the release-specific updater instructions for the existing installation. Keep the local deployment metadata and verify the URL stays the same.

Both paths should explain the permissions, **Clear local data**, and how to revoke access where shown in [Google Account connections](https://myaccount.google.com/connections).

## Initial GitHub issues

### R1 · Use the app in English

As a user, I want consistent English wording so I can follow the interface and instructions.

- **Given** a fresh installation, **When** I use the installer, dashboard, and demo, **Then** all app-owned labels and messages appear in English.
- **Given** an existing deployment with Triage mail, **When** I update to the new release, **Then** I can still find that mail and use my existing URL.

### R2 · Install or update my own copy

As a user, I want browser and Windows setup so I can pick the route that works for me.

- **Given** the release ZIP and a supported account, **When** I follow either install guide, **Then** I reach a private dashboard for my account.
- **Given** an existing installation, **When** I follow its update guide, **Then** my updated dashboard opens at the same URL.

### R3 · Try bulk cleanup with sample mail

As a visitor, I want to try the dashboard before I connect my account.

- **Given** the landing page, **When** I open the demo, **Then** I can select sample mail, preview a bulk action, inspect the result, and reset the demo without logging in.
- **Given** the published page, **When** I select **Download ZIP** or **View on GitHub**, **Then** I reach the release asset or repository.

### R4 · Find the release and track work

As a contributor, I want the docs, releases, and work items to be easy to find.

- **Given** the repository, **When** I open the README, **Then** I find the requirements, both setup paths, release ZIP, screenshots, and maintenance guide.
- **Given** the Kanban board, **When** I open a release card, **Then** I reach a GitHub Issue with an English user story and Given/When/Then criteria.

### R5 · Add and run cleanup regression tests

As a maintainer, I want a regression suite so a change to the dashboard, cache, or packaging does not silently break cleanup.

- **Given** fixed sample data, **When** the unit tests run, **Then** they cover sender and subscription grouping, selection across groups, protected-message confirmations, and suppression of duplicate successful unsubscribe requests.
- **Given** a partial failure in a bulk Trash or Triage action, **When** I review the result in the browser, **Then** counts and local data reflect completed actions and failed items remain available for review.
- **Given** eligible and manual-only subscriptions, **When** I confirm the demo action and retry, **Then** I see a result for each list and successful requests are not repeated.
- **Given** a release candidate and a dedicated Gmail test account, **When** I follow both install paths, **Then** I can authorize a private deployment, perform one reversible action on synthetic mail, and update it under the same URL.

Use the existing unit test runner or Node.js test runner, and Playwright against the app-level stub. Run automation in GitHub Actions without Gmail credentials. Use the stub for unsubscribe and outgoing mail scenarios. Attach automated results and the separate manual smoke checklist to R5. Keep the issue open until both results are recorded.

## Owner handoff

If the next step needs the maintainer’s login, permission grant, missing baseline, license, name decision, or publication approval, stop at that step. Report exactly what the maintainer needs to do, what is blocked, and what has already been completed. Resume from there after the maintainer responds.
