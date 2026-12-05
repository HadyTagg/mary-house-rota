# Mary House audit review

The manager log covers rota and publication activity, staff and settings, leave and attendance, training, payroll, accounts, and access to the audit log itself. Each event keeps its recorded actor and outcome. Searches use the subjects and names available when the event was written. The coverage date identifies when this database started recording the searchable history.

| Finding | Change and verification |
| --- | --- |
| Browsing a busy log required reading raw JSON. | The dated activity feed shows actors, affected staff, outcomes and UK times. Latest-change, blocked and failed cards lead to the event. The detail view compares before and after values, labels private changes and keeps the technical record available. Chromium checks covered desktop, phone, keyboard-accessible disclosures, filtered results and CSV in the server and standalone builds. |
| Busy access traffic obscured changes. | Managers can filter by activity area and recorded field changes. Account and password refusals identify the attempted action. Agency booking events capture returning-worker identity. A refused move retains the original and proposed duty dates, including overnight work. |
| A related operation loaded every page into the browser. | Related activity uses the ordinary 25-row feed. Managers can export the group or return to the page they came from. |
| A high event ID alone could admit a late commit into an earlier search. | Searches retain a PostgreSQL visibility snapshot and an upper event ID. A two-transaction regression keeps the late event out of the original results and CSV and finds it in a new search. Download receipts are bound to the initiating account. |
| A filtered download held the whole result in server and browser memory. | PostgreSQL streams CSV to the browser’s download manager. The JSON export uses the same cursor. Both read 256 records per fetch. Tests cover ordering, all matching pages, actor-specific receipts, formula escaping and denied staff access. |
| Rebuilding missing date information could load an entire database history. | Missing indexes are recovered in checkpointed batches. Historical leave reconstruction looks up the required shift parts and sibling outcomes. Tests restart a partially completed backfill, verify the event documents and exercise legacy overnight dates and previous unlock references. |

### Volume rehearsal

The local embedded PostgreSQL rehearsal added two million synthetic events with actor and staff identities, unique operations, dates, outcome variation and field changes. It also retained the 52 initial system and profile records. The HTTP download check verified descending IDs and the expected total. Measurements are from the original audit implementation’s local run.

| Operation | Elapsed |
| --- | ---: |
| First 25 events and outcome overview | 7 ms |
| Page near the oldest events | 3 ms |
| Combined actor, staff and action filters | 324 ms |
| Whole-word search | 266 ms |
| Stream 2,000,052 rows over HTTP | 30.3 s |

The CSV was approximately 499 MiB. Peak sampled Node resident memory for the sender and receiver together was 121 MiB with a 96 MiB JavaScript heap limit. PostgreSQL ran in a separate process. See the README for the repeatable command and storage measurements.

An upgrade from `test` at `32c54e7` preserved all 57 raw events in a disposable fixture, including timestamps and the two overnight booking matches across restart. The older MHR-017/MHR-019 replay requires the original release Git bundle or its historical commits. That fixture was unavailable during this review.

## Earlier audit acceptance · test release 1.18.0

Baseline 1.17.0 used separate shift, account and decision logs. The searchable history begins at the coverage marker created when this release first opens a database. The 50 fictional profiles and existing manager account remain available.

| Area | Events and evidence |
| --- | --- |
| Planner and reports | Manager workspace data requests, tab and week opens, date details, staff profiles, sessions, payroll period/person/version and print requests. Published planner navigation reads the whole week once. The polling endpoint returns only the version. |
| Schedule and workforce | Shift creation, editing and withdrawal, effective contracts, agreements, roles, profiles, archive/restore, shift staffing targets, shift times and weekend settings. Before/after records retain IDs. Notes and private reasons use change markers. |
| Leave and training | Original and adjusted bookings, attendance, paid hours, withdrawals and group changes. A partial attendance test produced a 60-minute attendance event. |
| Publication and bulk | Publication version and week. Copy week duplicates planned assignments to a selected destination, validates the whole operation and groups individual shift events by operation ID. |
| Payroll | Period configuration, sign-off, unlock with reason and re-sign. A locked-period leave request, unlock and successful leave booking were separately verified. |
| Identity | Sign-in, failed sign-in, sign-out, password and access administration. Profile rename and account deactivation preserved the earlier account UUID, display name, username and access level. A failed login stored the attempted username and excluded the password. |
| Audit access | Manager searches, event details, related records and full filtered CSV downloads. A staff audit request returned 403, recorded the denial and disclosed no results. |
| Integrity | A forced PostgreSQL audit insertion failure rolled back the shift. Replaying the subsequent successful save returned the existing shift. Direct updates, deletes and truncation of the audit table were rejected. |
| Search and download | An actor, affected person and payroll date range produced a 41-record result across two pages. The ordered CSV event IDs matched the complete paginated query at the same search boundary. |

The interface checks used two fictional managers and one staff account in a fresh local PostgreSQL cluster. Direct authenticated requests exercised blocked and retried operations, including requests the UI disables. A database trigger injected the write failure. A separate standalone-browser check covered creating a shift, searching for its staff member and opening its details.

The standalone history is a simulation. It is editable by the browser owner. Browser-only form changes and abandoned drafts do not constitute stored changes. Unsupported operations include external rota import, in-app database backup/restore and Sage export. See README for the risk of rolling a whole database back to an older backup. No physical backup recovery or off-device audit archival was verified.
