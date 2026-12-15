# Architecture

This short guide describes the release’s component boundaries and behavior to preserve. Verify the source paths and implementation details against the chosen revision before publishing.

| Component | Responsibility |
|---|---|
| Dashboard | Renders sender groups and subscriptions, maintains selection, previews operations, and presents results. |
| Apps Script | Hosts the private web app, validates actions, and accesses Gmail through the advanced service. The manifest defines access. |
| Gmail | Stores mail and app-owned labels. Mailbox changes go through the private deployment. |
| IndexedDB | Caches the local mailbox view. Document the stored fields, account separation, and what Clear local data removes. |
| Demo stub | Supplies fictional mailbox data and simulated outcomes at the dashboard boundary. Changes affect demo state only. |

## Maintenance

- **Sync and cache.** Show cached results while sync runs. Keep the list stable during review. Apply confirmed Trash and Triage changes to the view and local data. Document recovery after interrupted sync or API limits.
- **Bulk actions.** Keep preview, confirmation, and protection checks together. Apply confirmed results independently so partial failures are visible and can be reviewed.
- **Subscriptions.** Group by list identity and track successful requests. Show which lists need manual handling and avoid repeating successful requests.
- **Deployment.** Keep the same deployment ID on updates. Preserve access to existing labels and compatibility with prior installation metadata.
- **Extending the app.** Link the release’s source files for dashboard entry, server actions, cache, installer/updater, and demo stub. For a new mailbox action, update validation, preview, execution, results, and the matching regression check.
