# Audit acceptance · test release 1.18.0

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
