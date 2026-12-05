# Mary House Rota 1.19.6-test.14

From TEST `36ca45b43aa5eaf94df88014bd58e7aee1a95b70`. Move a group course to another week and remove a person who attended. Check the original weekly total, retained review marker, destination week, staff issue and payroll after reconciliation. Book direct durations of 0.10 and 0.20 hours. Check six and twelve minutes on the course and publication, with zero and fifteen minutes paid respectively.

# Mary House Rota 1.19.6-test.13

Starting TEST commit `66ff6e5f060734921e02001793f019c715580a18`.

- With Sunday Night signed at 11.5 care hours, open Monday’s 06:00–07:00 course and keep the nurse absent. Authorise 0.5 paid hours with a reason. Compare the earlier PDF, Monday’s 0.5 paid hours and the new staff issue. Changing to full attendance must identify the Sunday lock. A payment draft opened before another manager signs Monday must identify the new lock after a refused save.
- Compare a Wednesday 11:00–15:00 duty with the same attendance corrected from Tuesday. Training at 12:00–13:00 leaves both at three care hours and one training hour. Review shift on that gap must open the right duty, and the empty morning interval must offer Add shift alone.

Run `npm test`. Run `python test/browser/training_locks_and_gaps.py --postgres CASE` for `lock`, `direct`, `corrected` and `stale`. Repeat with the standalone HTML path in place of `--postgres`.

# Mary House Rota 1.19.6-test.12

The starting TEST commit was `0e2beaf08dfc31abab988120e6b6caa4744f4e5e`.

- Move a default-context 09:00–10:00 course to the following Monday at 15:00–16:00. Keep two nurses’ original attendance. Reconstruct one historical record whose only copy of the original session is in attendance history. Day view should show both nurses available either side of training. Their open and signed handovers should each show three care hours and one paid training hour for the four-hour duty. Check the earlier staff issue and signed version.
- Record five minutes of training at 10:00 during a 07:30–14:40 duty. The attendance editor and reopened detail should show five minutes attended and zero paid hours. Cover should resume at 10:05. After training, 425 care minutes round to seven hours. Absence leaves 7.25 care hours. An authorised half-hour payment for an absent attendee should leave factual attendance at zero.
- Correct the Split starting on 30 January 2027 to 31 January evening and 1 February morning. Sign February from a second session. Verify the pre-existing lock, the stale form, direct refusal and filtered audit CSV. Unlock and record a 04:00 departure. Six care and four sick hours should appear in the originating week.

New publications also show the factual duration of a direct course shorter than a quarter hour. Check that a five-minute attendance on a free date reads “5 minutes” for staff and that an earlier issue still displays its stored version’s wording.

Run `npm test`. Run `python test/browser/training_occurrence.py --postgres retained`, repeat with `short`, and run `python test/browser/departure_lock.py --postgres`. Repeat these three cases with the standalone HTML path in place of `--postgres`.

# Mary House Rota 1.19.6-test.11

The starting TEST commit was `f8d2dd6768b7831a6166513075bbeacdcfb30374`. In PostgreSQL and the standalone preview, the Leave list offered to edit a Payroll-origin Sunday Night absence after the following Monday's period was signed. Save rejected the change. The planner-origin entry already showed the lock. A rejected cancellation of annual leave paid alongside an overnight duty was indexed only on Sunday. Searching either affected date now finds the same audit event while the duty belongs to the employee.

The Leave list, booking forms, Payroll adjustment and save decisions now use the payroll owner's date and the dated duty records, including attendance that an operation restores or proposes. Interval ends are exclusive. The link for annual leave paid alongside work stays with its owner when the shift is reassigned. Payroll's adjustment form and both save paths share the projection of factual attendance and weekend credit before training. Staffing uses exact minutes, and payroll rounds the assignment after combining its worked parts and deducting applicable training.

Run `npm test` and `python test/browser/attendance_adjustment.py --postgres locks`. Repeat with `hours` as the last argument. Substitute the matching standalone HTML path for `--postgres` to run the same workflows on a phone-sized screen. The lock scenario checks both entry routes, a form opened before a second manager signs, both affected dates in audit detail and downloaded CSV, exact midnight, a one-minute carry, a corrected Saturday duty, the originating 11.5-hour PDF and the old staff issue after unlock and re-sign. The hours scenario compares displayed dates and estimates with reloaded work, weekend credit, published cells and individual signed PDFs.

For the fresh cross-period journey, run `python test/browser/shared_duty.py --postgres --journey` and repeat with the standalone HTML path and `--journey --confirmed`. These fixtures include independent managers, annual leave, sickness, on-duty training, issue, sign-off and a reasoned unlock.

# Mary House Rota 1.19.6-test.10

Starting TEST was 1.19.6-test.9 at GitHub `9e09d16759daf9245d792a523f5babfd8d4fc706`. Its packaged commit `367dad5cb5f190d02d73b6ffb0f75830edc7524b` has the same source tree.

| Shared rule | Before and after |
|---|---|
| Weekly duty placement | A rostered Sunday Night with annual leave on Monday 02:00–04:00 showed the full shift and “Attendance times unresolved” in the manager grid. The working and published grids now read the same dated work and absence intervals. Day view and the manager's Sunday cell retain the recorded evidence. The manager sees the leave category and staff see Unavailable. |
| Exact time and paid credit | The Leave form, both sickness routes and their save decisions use the same absence outcome. Attendance and payable credit stay distinct. Staffing checks, Day view and payroll use the same actual training interval subtraction, with rounding in payroll. A short worked interval can provide cover even when care pay rounds to zero. |
| Concurrent withdrawals | The previous confirmation rejected an unrelated save and continued to show an obsolete warning after a material change. Both save backends recompute the displayed withdrawal using the current record. A changed impact returns the revised warning and keeps the manager’s reason for another deliberate submission. |
| Dates of a payroll-lock refusal | Cancelling the Monday leave was correctly blocked by the signed Sunday period. The rejection only indexed Monday on a rostered Night. Linked leave decisions now include the protected duty dates in the audit filter alongside the attempted absence date. Separate alongside-work credits retain their own dates. |

The worked Night pays 9.5 care + 2 annual leave in the Sunday assignment’s period. Cancellation restores 11.5 care. An earlier signature and staff issue stay retrievable. Compare both valid representations of attendance and older records without saved absence intervals in `test/shared-duty.test.mjs`.

Run `npm test`. Run `python test/browser/shared_duty.py --postgres` and repeat with the current standalone HTML path. Add `--confirmed` to exercise explicitly confirmed attendance. Add `--journey` for two managers, cancellation and resubmission, a material withdrawal warning, short-work sickness, a five-minute attended course, publication, a cross-period leave refusal, audit CSV, unlock and two signed PDFs. The combined journey uses four weeks in PostgreSQL and five in the phone preview.

# Mary House Rota 1.19.6-test.9

Starting TEST was `1.19.6-test.8`, GitHub `6cefb1faec841493f57db01041c0472e8909830d`, packaged source `bc42f29f7c851f20836b90cffb0874dfc945b115`, tree `0f34b65445d51ff899cc9b920e32460e626b2565`.

| Finding | Reproduce and verify |
|---|---|
| MHR-153 | Move a course to the next payroll period. Retain one attendee on the original date, sign the later period and correct only the earlier attendance to 09:10–09:40. Check a 30-minute cover gap and 6.5 care plus 0.5 training hours. Protect the earlier date when it is signed and the destination when moving attendance there. |
| MHR-154 | Correct a Split by one day, record a Monday 04:00 departure in Payroll and reopen it in the planner. Saving the same facts must keep 6 care, 4 sick and 1 exceptional hour and must preserve the Monday absence in the staff issue. Explicit original planned times remain available. |
| MHR-155 | On a Sunday 20:30–Monday 08:00 Night, book time off to Monday 02:00. The manager and staff must find 02:00–08:00 work on Monday. Try with rostered work and with confirmed attendance. Check cover, the old issue and 6 care plus 5.5 compassionate hours in the originating week. |
| MHR-156 | Two managers open sign-off, and later unlock, for the same five-week period. The second submission is stale. Search for each refusal using the first, middle and last dates and compare the event IDs and actors with the downloaded CSV. Test a refused overlapping four-week period and exclude adjacent days. |
| MHR-157 | Book the only RN for five minutes, mark the duty wholly sick, approve a separate half-hour allowance and cancel the sickness. Confirm five minutes of cover, zero paid care and the half-hour allowance. Repeat above and below the quarter-hour threshold and compare a genuine no-work decision. |
| MHR-158 | From either date of a Night, book Monday 02:00–04:00 compassionate leave and cancel from Leave. The confirmation must name Monday. A genuine Sunday 22:00–00:00 absence names Sunday. After cancellation the new issue and signed report show the full 11.5-hour Night. |
| MHR-159 | For a historical course whose attendance must be separate from work, record absence, allocate overlapping care and try switching to attended. Check both entry orders, existing contradictory attendance at sign-off, a free hour, an authorised payment for absence and a modern on-duty course. |

Run `npm test` and the `test/browser/*29*.py` acceptance cases using disposable PostgreSQL and the rebuilt standalone preview. The cancellation case of `review29_leave.py` uses the additional argument `--cancel`. Existing packages retain their previously issued staff rotas and signed handovers.

# Mary House Rota 1.19.6-test.8

Starting TEST was `1.19.6-test.7`, GitHub commit `42634058c0840fabc8fc045912593899cf3f1072`, packaged commit `0c568b32ae9873c82167740292bc9eec0908f455`, with a shared tree of `54598559b6011e47b2048ac876823fa363ae8f8e`.

| Finding | Reproduce and verify |
|---|---|
| MHR-147 | Book Monday 02:00–04:00 off on a Sunday Night, once from each date. Compare the dated Leave list, profile, staff issue, origin-week credit and signed PDF. A single two-hour entry belongs on Monday in Leave. |
| MHR-148 | Correct a Sunday Night to finish at midnight. Sign 3.5 Sunday care hours and book Monday 07:00–08:00 training. Try booking before signing too. Check 06:59, 07:00 and 07:01 finishes. One minute of genuine overlap protects the signed duty. |
| MHR-149 | Move all of a Monday Night's actual work to Tuesday 11:00–15:00. The working grid must put the Daily shortage on Monday. For a separately starting Split, check both Monday shortages appear on Monday and Tuesday's cell carries neither. Compare Day view, Staffing checks, staff and payroll. |
| MHR-150 | Confirm a Friday 14:00–18:00 duty and attend an hour of training. Sign, unlock and change the plan to finish at 17:45. The attendance review should show four previously recorded weekend hours before training. Reconfirm the shorter time and compare the original 3 weekend hours with 2.75 on the re-signed PDF. |
| MHR-151 | Open a one-week contract, sign from another manager's screen, then submit. Compare the stale refusal with a locked refusal. Search all seven dates and adjacent dates, then move an agreement between disjoint periods. Match the dates, person and record in audit detail and CSV. Check the signed 30-hour contract, 3.75 care hours and the original staff issue. |
| MHR-152 | On a continuous Sunday Night, book Monday 02:00–04:00 off with assumed and explicitly confirmed attendance. Both new staff issues should show Unavailable at those Monday times. Keep the private category in the manager's view and preserve the earlier issues and the original payroll week. |

Run `npm test`. The Chromium cases are in `test/browser/review28_leave.py`, `review28_training.py`, `review28_staffing.py`, `payroll_review28.py` and `review28_audit.py`. Use disposable PostgreSQL and the standalone HTML for the corresponding workflows.

# Mary House Rota 1.19.6-test.7

Starting TEST was `1.19.6-test.6`. GitHub commit `a34b33f119dda30d080cc7d7e23505b94160c693` and packaged commit `44fd7147efe43c4da16b9a85c2130d81222f5bbf` have the same source tree. The cases below also reproduced on the previous TEST package, `1.19.6-test.5`.

| Finding | Shortest reproduction and original result | Expected result and control |
|---|---|---|
| MHR-141 | Record absence or partial attendance, move the course and change the posting date in the attendance form. The form selected full attendance and paid the full hour. | Preserve the selected outcome and payment. Check an absence at 0 hours, a 30-minute partial attendance, and an absence with an authorised 15-minute payment. Moving a partial record outside the proposed course times requires the manager to choose valid times. |
| MHR-142 | Move a group into the next pay period, remove one attendee, retain their earlier attendance and sign the earlier period. The open group could no longer be amended. A rejected move for the current group could also appear under the former attendee. | Amend the open booking for the current attendee. Protect the signed attendance when deleting the course or reattaching that person. Check both periods, the old staff issue and the dates and people in the filtered audit CSV. |
| MHR-143 | Correct a Sunday Night wholly onto Monday 11:00–15:00 and add a firm restriction. Both weeks refused publication, leaving Sunday's old shift on the staff rota. | Reissue Sunday without the duty. Monday identifies the conflict and retains its last issue. A preference allows Monday's issue with an advisory. Payroll still counts four hours once in the originating week. Check a duty ending at midnight and one continuing for a minute. |
| MHR-144 | Correct a Sunday Night wholly onto Monday and record training over every working minute. The corrected employee disappeared from Monday Day view. A directly booked Monday colleague was listed. | List both duties and explain the loss of floor cover. The Daily result is 0 of 1, both employees get 1 training hour and zero care. Moving attendance one minute later restores the first minute of cover. A real overnight carry-in keeps its label. |
| MHR-145 | Record an entire five-minute duty as compassionate or maternity leave through Payroll. It disappeared from the manager's Leave tab even though staff saw Unavailable. | Keep the dated entry visible through sign-off. Compare booking through Leave with recording time off in Payroll. Five and seven minutes pay zero. Eight minutes pay 0.25 hours. |
| MHR-146 | Amend the title of a separate untimed Monday course while a signed Sunday Night runs to 02:00. The manager's form demanded an unlock for an amendment that the server accepted. | The form and server use the existing course context. Keep the signed three Sunday care hours, amend the Monday course, pay one training hour in the next period and check the new staff issue and audit. Protected on-duty attendance continues to require an unlock. |

Run `npm test`. Use `python test/browser/review27.py --postgres CASE` and repeat with the standalone HTML path in place of `--postgres`. The six repair cases are `attendance-date`, `detached-lock`, `publication-week`, `training-day`, `zero-leave` and `separate-lock`. The independent `journey` checks two managers editing RN cover, annual leave alongside work, sickness at 08:08, a 23:46–03:24 Night with training from 02:07–02:19, consecutive payroll signatures, staff issues, printed PDFs and audit CSVs. PostgreSQL uses a four-week period and the phone preview uses five weeks.

# Mary House Rota 1.19.6-test.6

Starting TEST was `1.19.6-test.5`, GitHub `2ffc6a211ff11dacd90fdd173cfcae2117d5181e`, package `6d32692040e069bbd6a655491ce4437ec21fec5b`. Both had the same source tree.

| Finding | Before repair | Verified outcome |
|---|---|---|
| MHR-136 | Moving a named Sunday Late entirely to Monday preserved seven weekend hours. | The corrected and directly booked Monday Late each earn seven care hours and zero weekend hours. The earlier signed Sunday report retains its four hours. Test all four named shifts around Friday to Monday, the Friday Long day setting, training deductions and a Sunday Night continuing at its booked Monday finish. |
| MHR-137 | A new Monday week of compassionate leave could invalidate training capacity used by the preceding signed Sunday duty. | The booking is refused with the signed period and the minutes short. Its employee and both dates resolve to one blocked audit event in detail and CSV. Verify a different employee’s booking, signed 17-hour Sunday, seven training hours the next week, maternity leave, cancellation and re-signing. |
| MHR-138 | A removed attendee who kept First Aid appeared at Fire Drill when the group returned to the original slot. | The two people see the correct titles, each attendance is paid once, the prior issue is preserved and a detached attendance requires no further reconciliation. Check spelling-only amendments and historical records. |
| MHR-139 | Clearing the first duty from a corrected two-date Split rejected its previously accepted Monday second duty. | Save and reopen Monday 01:15–03:15 by itself. The first pair stays empty, the staff issue shows the Monday interval, and signed Payroll credits two care hours once in the originating week. Check restoring both duties and the first only. |

| MHR-140 | On shutdown PostgreSQL could stop before HTTP requests and idle clients had drained. A routine stop sometimes exited with an unhandled connection error. | Hold an ordinary manager save at the writer lock, stop the service, release it and restart. The saved shift, single audit event, previously signed handover and issued week must survive. Repeat with a terminal interrupt and an in-flight transaction longer than five seconds. |

Run `npm test` and `python test/browser/review26.py --postgres CASE` for `premium`, `reservation`, `occurrence`, `second-only`, `precision` and `journey`. Substitute the generated preview path for the phone workflows. The journey uses fresh accounts to shorten two RN shifts, record sickness and annual leave, attend training across the payroll boundary, publish both weeks and print consecutive signed handovers. Review the historical cases below with their original fixtures.

# Mary House Rota 1.19.6-test.5

Starting TEST commits were `be5a3c6a78fd3f3d29deed38ba730405db73cffe` on GitHub and `7d64bbe2f980cb8d7bd09992264ea3c5ba0d21c1` in the packaged history.

| Finding | Acceptance check |
|---|---|
| MHR-129 | Move between Early and Late before saving. Check the RN and female Early shortages at 0 of 1 for 07:30–14:30, the selected counting role, the independent Late RN target and each draft’s effective date. |
| MHR-130 | Select the annual leave week first and last. Both bookings retain the Early and pay 17.5 leave plus 7 care. Check the destination contract default, amendment, cancellation and original signed report. |
| MHR-131 | Reject adding 16:00–18:00 care that would leave 360 minutes for 420 minutes of training. Check allocation, editing, payroll adjustment, atomic week copy and leave cancellation. Permit 16:00–17:00. Match the refused submissions to the affected person and both dates in audit detail and CSV. Check 17 care hours in the first signed period and 1 care plus 7 training in the next. |
| MHR-132 | Compare a corrected Monday/Tuesday Split with a direct booking and a Sunday-start control. Each pays four care hours. Only the genuine weekend start earns four weekend hours. Check the originating payroll week, original issue, open PDF and both signed versions. |
| MHR-133 | Compare Payroll departure and planner sickness. Confirm 07:30–07:35 and 07:30–07:33 cover, the precise start of each gap, zero paid care and respectively seven or zero sick hours. A whole-shift sickness control supplies zero minutes of cover. |
| MHR-134 | Move a referenced shift to another person in another period, publish and sign. Amend the original employee’s annual leave from two hours to three, verify their own lock, unlock and cancel. The other employee’s signed report retains seven care hours and zero leave. |
| MHR-135 | Retain First Aid on 30 November and record Fire Drill on 7 December. Verify the manager grid, Training list, both issued weeks and one training hour for each employee. MHR-035 continues to check spelling corrections and preservation of the earlier issue. |

Run `npm test`. Run `python test/browser/review25.py --postgres CASE` with `bands`, `weeks`, `capacity`, `restoration`, `premium`, `minutes`, `detached` and `titles`. Substitute the standalone HTML path for `--postgres` to repeat the manager and staff workflows at phone width. Use fictional accounts and disposable records.

# Mary House Rota 1.19.6-test.4

Starting TEST commits were `edfb6e80078fd8a7b53c6c49e5d13e54f0478ce2` on GitHub and `6c6535528b92df1441f01e590d9f44fc68e0abeb` in the complete package.

| Finding | Acceptance checks |
|---|---|
| MHR-123 | Change the effective date before and after editing shift staffing targets, shift times, a contract pattern and the Friday premium. Check both 0-of-1 shortages, a 14:45 Early finish, 30 contracted hours with two overtime hours on 32 worked, then 36 contracted the next week. A full 13.5-hour Friday Long day earns six weekend hours. Earlier settings, plus untouched fields already effective on the destination date, remain available. |
| MHR-124 | Add a third attendee to a reconciled group session. Check full Early RN cover and seven care hours with zero training for the absent RN. The second employee has one attended entry and retains the authorised 1.25-hour payment. The new attendee needs a decision. Moving the course to a new date prompts review. |
| MHR-125 | A Sunday duty of 17 hours leaves eight Monday hours available for separate training. Nine hours require reconciliation. After the Sunday period is signed, the attempted nine-hour decision is rejected, indexed against both dates and visible in the filtered audit CSV. Exact Monday attendance 17:00–19:00 pays two hours in the next period. The Sunday PDF still pays 17 care hours. |
| MHR-126 | Confirm 07:30–07:35 with blank clock fields, then explicitly with both times. Both keep five minutes of RN cover and zero paid care hours. Choosing no work moves the start of the shortage back from 07:35 to 07:30. Check publication and three signed versions across two unlocks. |
| MHR-127 | Book and re-save 23:00–00:00. Also enter and re-save those times for a direct-hours attendance. The Night has precisely 60 minutes without RN cover. Its signed report pays 10.5 care hours and one training hour. Midnight starts are valid and zero-duration courses are refused. |
| MHR-128 | Open either corrected Split duty. The manager sees Monday 7 December 20:00–22:00 and Tuesday 8 December 01:00–03:00. Both issued cells agree and the originating week pays all four hours once. |

Run `npm test`. For the manager and staff workflows run `python test/browser/review24.py --postgres CASE`, using `settings-first`, `date-first`, `members`, `neighbour`, `short`, `midnight` and `split`. Use the standalone HTML path in place of `--postgres` for the phone-sized preview. The cases use disposable fictional data, rendered PDFs, expanded audit detail and downloaded CSVs.

# Mary House Rota 1.19.6-test.3

Starting TEST commits were `205cdf3e1182430ceea4f3f315cb47324d1249af` on GitHub and `d5be7738773dcfc874d0c67e41085fce7f1fb929` in the complete package.

| Finding | Regression fixture and expected outcome |
|---|---|
| MHR-118 | With care 08:00–00:00, either booking order leaves 480 minutes available for separate attendance. Training and Payroll flag 540 minutes. Confirming 00:00–08:00 gives 16 care and 8 training hours. The on-duty and authorised paid-absence controls retain their respective treatment. |
| MHR-119 | The Thursday Custom duty corrected to Friday 14:00–17:00 and a directly booked Friday duty both pay 3 care and 3 weekend hours. Changing the Friday Late start to 14:15 changes each weekend credit to 2.75. Reopening v1 still shows 3. |
| MHR-120 | A one-shift or seven-hour firm cap applying from Friday checks the whole working week. An additional Thursday or Friday is refused in either entry order. Moving and copying into this conflict preserve earlier assignments and the previous issue. A preference permits publication with an advisory. |
| MHR-121 | Selecting Registered Nurse before or after entering the effective Monday gives the same dated history. The earlier Support Worker and later RN duties appear under their recorded roles, and the new RN allocations meet the target. |
| MHR-122 | Both five and ten minutes of booked annual leave prompt for pickup consent. Cancellation adds zero shifts. Confirmation adds one. Staff see the five-minute case change over at 14:25. The signed totals are respectively 10 care and zero annual leave, or 9.75 care and 0.25 annual leave. |

Run `npm test`. The new manager and staff workflows use `python test/browser/review23.py --postgres CASE` with `separate`, `weekend`, `limits`, `roles` and `pickup`. Replace `--postgres` with the standalone HTML path to run each on the phone preview. The tests use fictional records and inspect reloaded decisions, publications, payroll PDFs, audit detail and filtered CSVs.

# Mary House Rota 1.19.6-test.2

The starting TEST trees matched the reviewed GitHub commit `ef1c2abd2c83b434053f6aee9ec28d8c0749bbbf` and packaged source commit `85d8a2fc1e8cda9eeb88ff3c1318e062a532f9fc`. This release uses fictional staff and disposable test databases.

| Finding | Regression and acceptance |
|---|---|
| MHR-112 | A Thursday/Friday Split and two separate Custom duties each earn 4 care and 3 weekend hours. With Friday Late starting at 14:15 and half an hour spent in training, each earns 3.5 care and 2.25 weekend hours. Original and corrected signed versions are independently printable. A separate sickness case checks the stored weekend minutes and Sunday Night retains 11.5 weekend hours. The earlier Sunday-to-Monday Split case retains all 10 weekend hours. |
| MHR-113 | A profile opened before a dated role change includes the archived RN role effective that day. Changing the email updates only the email in audit. Earlier RN cover, the staff issue and the following Monday’s Support Worker role survive the save. New duties cannot use the archived role. |
| MHR-114 | Five minutes of full attendance with unknown times blocks sign-off when the attendee has a shift. Confirming 10:00–10:05 removes five minutes of cover. The signed handover pays 7 care hours and zero training. Marking the attendee absent instead pays 7.25 care hours and keeps full cover. |
| MHR-115 | Three shifts ending at 14:37 earn 21 hours and fit a 21.25-hour limit. Three ending at 14:38 earn 21.75 and breach a 21.5-hour firm limit. Saving and publication agree. The checks cover advisory limits, moves, atomic week copy, separate shift counts, wholly sick assignments and rounding a Split once. |
| MHR-116 | Two staff accounts named Alex Sample see **You** beside their own Early or Late duty, including after filtering, reopening and a profile rename. Identity comes from the signed-in account. The team payload includes display fields and the viewer’s own marker. Earlier issues keep their frozen names and duties. |
| MHR-117 | Rounding a 0.4-hour input to 0.50 hours and paying 0.25 hours for a historical 20-minute course are expected. A title-only edit retains all 20 booked minutes, its reconciled attendance and its duration history. A deliberate duration edit to 0.4 hours records the change to 30 minutes. |

Run `npm test`. Run `python test/browser/review22.py --postgres CASE` for `pay`, `profile`, `training`, `limits`, `identity` and `duration`. Repeat with the standalone HTML path in place of `--postgres`. These cases exercise authenticated manager and staff screens, compare rendered Chromium PDF rows and inspect audit detail and downloaded CSV.

# Prior test release 1.19.6-test.1

Reviewed TEST was GitHub commit `bba0c6ff3edd76c9f138062ad062c1ea598b9f97` and packaged commit `b0cf833ad35df2bd39bc488c21a2b08ddc7bbbff`. The reviewed build accepted Monday's restricted Split duty and rejected a permitted Night when the latest finish was blank. The regression cases reproduce both failures before the fix.

| Finding | Regression and acceptance |
|---|---|
| MHR-110 | A Sunday 20:00–22:00 / Monday 01:00–03:00 Split conflicts with Monday’s 09:00–17:00 firm agreement on allocation, move, week copy and publication of either week. The conflict identifies Monday’s duty. Existing issues and assignments survive refusals. A preference permits publication with an advisory. Under the firm rule, a corrected Monday 10:00–12:00 duty publishes, with four care hours credited to the original week. Weekly limits count one assignment. A continuous Night keeps its original duty date across midnight and a return from sickness. |
| MHR-111 | A 20:30–08:00 Night passes an earliest start of 20:00, a latest finish of 08:00, or both. 19:59 and 08:01 fail their respective limits. With an explicit midnight finish, 20:30–00:00 passes and 00:01 fails. Publication applies the same rules to saved shifts. Accepted Nights retain 11.5 care hours, or 3.5 for the midnight finish. |

Run `npm test`. Run `python test/browser/review21.py --postgres split` and repeat with `night`. Replace `--postgres` with the standalone preview path to run the phone cases. The workflows use fictional manager and staff accounts and check saved state, issued staff cells, payroll PDFs, audit detail and filtered CSV.

# Prior test release 1.19.5-test.3

The previous TEST head matched the reviewed commit `7ab8024d44d5fdebd56d9a3e32bf98056b8e6aa0`. The ZIP includes the resulting commit in BUILD.txt and the TEST Git bundle. These checks use disposable fictional records and separate manager and staff sessions.

| Finding | Acceptance evidence |
|---|---|
| MHR-106 | A second manager changed the proposed RN’s role to Support Worker. Before committing, the editor retained the draft, named both roles and displayed 0 of 1 RNs for 07:30–14:30. Cancellation created no shift. Deliberate confirmation created one Support Worker allocation, including after an exact retry. Day view, Staffing checks, the staff issue, audit detail and CSV agreed. A stale quick allocation also opened the full review. |
| MHR-107 | While the first manager waited for the re-signing response, a second manager signed the next period. The first manager opened period A v2 and printed five hours for Orla after refresh. A v1 remained available at four hours. The print audit detail and CSV identified the versions. A committed signature survived a lost response, both when retried and when recovered after refreshing the page. |
| MHR-108 | With 12 hours of sickness and 11 compassionate hours, both entry orders showed 120 minutes attended against 60 available. Payroll refused to sign. After recording attendance from 12:00 to 13:00, the open and signed PDFs showed 24 hours and the staff issue showed the attended interval. The attendance decisions were verified in audit detail and CSV. Separate direct-hours sessions share the remaining time. An authorised payment for absence consumes no attendance time. |
| MHR-109 | On both searchable shift forms, Saskia showed Support Worker on Monday, Registered Nurse on Thursday and the custom role effective on Saturday. Switching dates and people refreshed the labels. A new Thursday duty appeared as RN in Day view and the staff issue. An existing Friday shift retained its previously allocated Support Worker role. |

Run `npm test`. For the browser cases, run `python test/browser/review20.py --postgres CASE` for each of `role-change`, `signature`, `capacity` and `pickers`. Repeat with the standalone HTML path in place of `--postgres`. The review18 and review19 workflows below cover MHR-098 through MHR-105.

# Prior test release 1.19.5-test.2

The TEST head before this release was the reviewed commit `582d9251b83bfaaab5e33115038c63059b189df4`. BUILD.txt identifies the new commit. The browser checks use independent fictional manager and staff sessions, a disposable PostgreSQL database and fresh phone-preview storage.

| Finding | Acceptance evidence |
|---|---|
| MHR-102 | Orla’s four-hour PDF excluded Jamie’s maternity conflict and workshop, and the third employee’s missing payroll reference, with reconciliation expanded and collapsed. The all-staff report retained the manager’s period-wide information. The three print events matched their recipients in audit detail and filtered CSV. The prior delayed-print, version-switch and audit-failure cases also passed. |
| MHR-103 | Two managers opened different RN allocations. After one manager shortened the first RN’s shift, saving the second RN’s new allocation retained the draft and displayed 1 of 2 from 12:00–14:30. Cancelling created no shift. Confirming created one, and Day view, Staffing checks and the new issue agreed. An unrelated edit allowed the original save. An exact retry preserved the revision and single completed audit event. |
| MHR-104 | In both entry orders, adjacent sickness and compassionate leave covered the date and blocked signature of direct-hours attendance. The warning identified the employee, date, categories and both duties. After marking training absent the signed PDFs showed 12 sick, 12 compassionate and zero training hours. A free hour at noon supported one hour of timed attendance with 23 hours of leave. The cross-period test also checks the union of reservations from different originating payroll periods. |
| MHR-105 | Saskia’s Monday duty appeared under Support Worker, Thursday under Registered Nurse and Saturday under a newly created role. Both planners listed each duty once under All roles. Day view showed her assigned Thursday role, the published RN target was met and the older issue retained its original roles and grouping. |

Run `npm test`. Run `python test/browser/review19.py --postgres CASE` with each of `privacy`, `allocation`, `reserved` and `roles`. Repeat with the standalone HTML path in place of `--postgres`. Use the review18 cases below for MHR-098 through MHR-101. The print checks read text from Chromium-rendered PDFs.

# Prior test release 1.19.5-test.1

Reviewed TEST head `545af495b6a33fd4795670bc6b66e500b46fb284` was the parent of this release. The following checks use fictional records in separate manager and staff sessions on disposable PostgreSQL and in fresh standalone preview storage.

| Finding | Regression |
|---|---|
| MHR-098 | Direct-hours attendance on individual or whole-week compassionate or maternity leave blocks sign-off in either entry order. Marking training absent produces 4 or 35 leave hours, zero training and private unavailability. A free-date attendee and an authorised payment for absence each earn the expected training hour. |
| MHR-099 | Capture the displayed handover and its audit scope together when Print is requested. Delay the successful audit response while switching recipients, all staff, periods and signed versions. Compare PDFs with event detail and filtered CSV. Simulated audit failure suppresses printing and the manager can retry. |
| MHR-100 | The Leave list and its totals credit a whole-shift absence once on its first reserved duty date. A corrected Monday duty shows 3.5 hours on Monday after signing. Both signed payroll periods retain the original Sunday payroll attribution. A same-date four-hour absence stays on its working date. |
| MHR-101 | Training lists each session once for the selected staff and dates. Scheduled and recorded attendance dates are labelled separately. November attendance remains searchable after the group moves to December. The staff planner and signed payroll reflect each person's reconciled date. |

Run `npm test`. Run `python test/browser/review18.py --postgres CASE` and repeat with the standalone HTML path in place of `--postgres`. The cases are `print`, `direct` and `dates`. PDF assertions render the document and print stylesheet captured at the application print call in Chromium. MHR-094 through MHR-097 remain covered by the review17 workflows.

# Prior test release 1.19.4-test.8

Staff dropdowns list the available profiles by surname. Search using all or part of a name or staff ID, in any order. For group training, open **Choose attendees**, select people across searches, then choose **Apply selection**. Cancel or Escape discards the changes made in the picker.

# Prior test release 1.19.4-test.7

Find staff on Training and Leave by name or staff ID. The selected date range applies to matching training sessions and leave hours. Choose a person from the filtered staff list to see their records.

# Prior test release 1.19.4-test.6

Find staff by name or staff ID on the Staff and Payroll handover tabs. The directory respects the archived-staff setting. Payroll searches the recipients of the displayed handover, including its recorded names on signed versions. Select a match to open the individual report.

# Prior test release 1.19.4-test.5

The Leave tab shows annual, compassionate and maternity hours beneath the booked total for the selected dates and staff. Whole-week bookings contribute their weekly credit once. Individual entries use the existing quarter-hour rounding.

# Prior test release 1.19.4-test.4

Day view shows the assigned role beside each scheduled employee and beside the names counted or in training in the cover breakdown. Role labels follow the shift assignment and the configured role names.

# Prior test release 1.19.4-test.3

Female staffing details now use the roles selected in Settings when deciding where one cover interval ends and the next begins. Two eligible staff working 07:30–14:30 appear together for the whole interval when a Chef starts at 10:00. The regression also checks training for that Chef, adding Chef to the selected roles and a third eligible worker starting at 10:00.

# Prior test release 1.19.4-test.2

The TEST head matched the reviewed `1.19.4-test.1` commit `94706eff28b3c1e285d519cd58d889a48f88fa63`. BUILD.txt gives the resulting commit.

| Finding | Verification |
|---|---|
| MHR-094 | Both entry orders for individual and weekly compassionate and maternity leave blocked sign-off. Training and Payroll named the person, the date, the category and 09:00–10:00. Marking training absent produced 4 or 35 leave hours and zero training in open and signed handovers. Staff saw Unavailable. A database created by the reviewed build retained its earlier issue and its editable contradiction was detected. Controls cover a free date, annual leave alongside work and reasoned payment for a training absence. |
| MHR-095 | Separate managers edited different RN assignments. After the other RN shortened their shift, the first editor kept the 14:30 draft and showed 1 of 2 from 12:00–14:30. Cancellation preserved the plan. Deliberate confirmation, Day view, Staffing checks and the issue agreed. An unrelated edit permitted the original save. An exact retry returned the saved revision. Audit details and downloaded CSV confirmed each actor and one completed edit. |
| MHR-096 | A Sunday Split showed the following Monday’s 07:30–14:30 shortage before allocation and when reopened from either date. Day view, Staffing checks and the issue showed 1 of 2. The second RN cleared the shortage. Each duty appeared in its working week, the older issue retained its result and payroll credited nine hours to the originating week. |
| MHR-097 | With the period ending 27 December signed, the manager entered 13:00–14:00 attendance during the 10:00–14:00 course. The same form and server refused 11:00–12:00 and full attendance. Audit detail and CSV returned both refusals on the protected and training dates. Staff saw the attended hour after the unavailable duty. The previous signed handover retained 3.5 sick hours and the next signed handover paid one training hour. |

Run `npm test` for the 179 automated tests. Run `python test/browser/findings.py` for the PostgreSQL browser suites, pass `--review17` for these four cases, or pass the standalone HTML path for the phone-preview suites. PostgreSQL browser checks read the figures back from printed PDFs. All writes use disposable fictional records.

# Prior test release 1.19.4-test.1

The test head matched the reviewed 1.19.3-test.6 commit `90b56df4e606d56918c761db47114be2d257a083`. All three findings reproduced on that build using a disposable PostgreSQL database. BUILD.txt identifies the resulting TEST commit.

| Finding | Verification |
|---|---|
| MHR-091 | Two independent managers shortened different RN Early shifts to noon. The second save showed the new 12:00–14:30 shortage and kept the draft. Cancelling retained one RN. Deliberately saving gave 0 of 1 in Day view, Staffing checks and the published week. An unrelated edit allowed the original save. An exact retry returned the committed revision with one completed edit. Audit details and filtered CSV identified both actors. |
| MHR-092 | Training and Payroll named the employee, the leave category and the 09:00–10:00 overlap. Compassionate and maternity leave both blocked sign-off in both entry orders, including an existing contradictory maternity record from the reviewed build. For each category, training marked absent paid four hours of leave. Genuine attendance with leave from 10:00–12:00 paid one care hour, one training hour and two leave hours. Reloaded staff issues, open and signed handovers and PostgreSQL PDFs agreed. Reasoned paid training absence and annual leave alongside work retained their independent credits. |
| MHR-093 | The signed period ending Sunday 27 December locked training overlapping the corrected Monday 08:00–12:00 sickness. The Monday issue showed unavailability and the signed PDF retained 3.5 sick hours. The refusal was searchable on both dates with the same audit ID, employee, actor and lock outcome in detail and CSV. An unrelated Monday workshop remained editable. After an authorised unlock, overlapping attendance blocked both signatures until reconciled. Both periods then signed, and the original signed report remained available. |

Run `npm test` for the 174 automated tests. Run `python test/browser/findings.py` for the PostgreSQL browser suites, `--review16` for these findings, or pass the standalone HTML path for phone-preview verification. All write and upgrade checks use fictional accounts and disposable data. PDF checks read the payroll figures from Chromium-generated files.

# Prior test release 1.19.3-test.6

The TEST head matched the reviewed build, `1.19.3-test.5` at `25a482d085287525a1c0f9b6f58737bf17ba9c8e`. BUILD.txt records the new commit. Verification used disposable PostgreSQL databases and independent fictional manager and staff accounts. The phone preview used fresh browser storage.

| Finding | Verification |
|---|---|
| MHR-088 | Payroll and Training identify the person and the precise 09:00–10:00 overlap. Both entry orders and an existing record from the reviewed PostgreSQL build blocked sign-off. Marking training absent produced four sick hours and zero training or care. Limiting sickness to 10:00–12:00 produced one care, one training and two sick hours. Each reconciliation totalled four in the open and signed handover and PDF. Staff saw the confirmed care and training or whole-duty unavailability. A reasoned payment for an absent attendee remained available. |
| MHR-089 | One manager held an Early edit open while another confirmed 07:30–14:30 in Payroll. The stale save refreshed the warning and preserved the plan, 420 confirmed minutes and 1 of 1 RN. The fresh editor showed the full Early shortage. Intentionally saving required attendance review, and replaying the same save produced one committed edit. Reconfirming restored cover and signed seven care hours. Audit detail and CSV distinguished the managers and the blocked and completed changes. |
| MHR-090 | The Sunday Long day corrected to Monday matched a Long day booked directly on that Monday. Day view, Staffing checks and the issue showed Early cover from 08:00–14:30 and Late from 14:30–16:00. Late was short from 14:00–14:30. Daily counted zero Sunday and one Monday. Staff saw Monday 08:00–16:00. Open and signed PDFs credited eight care hours in the original week and zero in the next. Earlier publications retained their contents. |

Run `npm test` for the 169 automated tests. Run `python test/browser/findings.py` for the full PostgreSQL browser suite, `--review15` for these cases, or pass the standalone HTML path for the phone-preview regressions. The PostgreSQL print checks use Chromium and read the figures from the generated PDFs.

# Prior test release 1.19.3-test.5

The test branch started at the reviewed commit `0fe2a0912e4ae720e35642f0f1301c2c51a4f418` (1.19.3-test.4). BUILD.txt identifies the release commit. All four findings reproduced on the reviewed source. Acceptance used fictional staff, independent accounts, disposable PostgreSQL databases and fresh standalone browser storage.

| Finding | Verified outcome |
|---|---|
| MHR-084 | Whole-week compassionate and maternity leave each blocked a Payroll correction moving the duty start to Monday. Keeping the time off gave 0 of 1 RN, private Unavailable on the issued rota, zero care and 35 hours of leave. Cancelling the leave and confirming the Monday duty gave 1 of 1 RN, four care hours and zero leave. Booking leave after confirming Monday also removed the duty. An existing conflict between adjacent four-week periods blocked sign-off on either side and a 35-to-34-hour leave amendment. After reconciliation, re-signing retained earlier signed reports. Sunday carry-in, restoration and annual leave alongside work passed. |
| MHR-085 | Custom and Split duties corrected to 14:00 covered Late throughout the 14:00–14:30 handover. Early was short for both the RN and female minima. The original finish could be at or beyond the corrected start. The manager Day and Staffing checks, new publication and staff times agreed with a directly booked 14:00 duty. The person who began at 13:00, went sick at 13:45 and returned at 14:15 remained on Early until its finish. Open and signed PDFs preserved the recorded work and absence. |
| MHR-086 | A Sunday Night interrupted by Monday sickness from 03:00–04:00 counted once on Sunday and zero times on Monday before and after republication. Night cover resumed at 04:00. Open and signed payroll credited 10.5 care and one sick hour in the starting week. On-duty training, a separately starting Monday Split duty and a Night corrected entirely to Monday passed as controls. |
| MHR-087 | A manager submitted individual annual leave alongside work after another manager signed. For both the stale submission and the payroll-lock refusal, employee/date and shift-reference searches, event detail and downloaded CSV agreed on the event ID, shift, actor and explanation. Both PostgreSQL and the phone preview preserved the duty, leave records and signed report. The ordinary time-off choice retained its reference. |

Run `npm test` for the 166 automated tests. Run `python test/browser/findings.py` for the complete PostgreSQL browser suite, `--review14` for this release, or pass the standalone HTML path for phone-preview regressions. The print checks read figures from Chromium-generated PDFs.

# Prior test release 1.19.3-test.4

The test head matched the reviewed 1.19.3-test.3 commit `cce12d84103b165543aacf3c2699b6d3dac14522`. BUILD.txt identifies the new commit. Acceptance used fictional accounts, disposable PostgreSQL databases and fresh browser storage.

| Finding | Verification |
|---|---|
| MHR-080 | The form counted the Sunday Night corrected to Monday 11:00–15:00 as one duty in 7–13 December and zero in the preceding week. Booking the Monday week off gave 0 of 1 RN, Unavailable on the new staff issue, zero care in the originating week and 35 compassionate hours in the leave week. An ordinary Monday duty gave the same result. The preceding-week booking retained four care hours and Monday cover. Cancellation restored the corrected times. The tests also cover Sunday carry-in, a two-date Split, keeping annual leave alongside work, and existing sickness. |
| MHR-081 | Payroll identified the person, shift and standalone Wednesday leave when a correction would overlap it. Saving No hours worked retained Unavailable and paid four compassionate hours with zero care. After cancellation of the leave, confirming 11:00–15:00 restored one RN and paid four care hours with zero leave. Day view, Staffing checks, staff publications, open reports and signed Chromium PDFs agreed. Tuesday work ending at midnight remained valid. Historical contradictory records blocked signing both an open period and an unlocked period. Resolving the contradiction allowed a new signed version and retained the original PDF figures. |
| MHR-082 | PostgreSQL and the phone preview each retained one event ID per refused request across all seven dates in 7–13 December. For the move from 4–10 January, every date in both weeks matched, and the intervening dates checked were excluded. The audit detail and downloaded CSV identified the manager and lock. A form submitted after another manager signed gave a stale-revision event for the attempted week. Each refusal preserved the saved rota, leave and signed handover. |
| MHR-083 | Staff selected Registered Nurse and jumped to a week issued with Nurse Team. All roles immediately showed 50 people including the renamed nurses’ duty. Week arrows, a valid role selection and a named search also passed on the PostgreSQL application and the standalone phone preview. |

Run `npm test` for the 160 automated tests. Run `python test/browser/findings.py` for the full PostgreSQL browser suite, or add `--review13` for these four findings. Passing the standalone HTML path exercises the phone preview, including the new audit and filter cases. Payroll print checks inspect Chromium-generated PDFs.

# Prior test release 1.19.3-test.3

The test branch started at the reviewed 1.19.3-test.2 commit `1b8d73a85e0985e48eca0361782d6da2ac323fc7`. The release commit is in BUILD.txt. Tests used fictional manager and staff accounts and disposable PostgreSQL databases.

| Finding | Acceptance evidence |
|---|---|
| MHR-078 | A manager booked four annual leave hours off and accepted the confirmation to allocate a second four-hour duty. Cancelling the leave identified both shifts while the pickup was working and after Payroll recorded it sick. Reload preserved both records. The Daily RN check showed 0 of 1, the staff issue showed unavailability, and open and signed PDFs showed zero care. The rejected cancellation had matching detail and CSV IDs, both shift references, the manager and the overlap explanation. Restoration succeeded when the sickness ran 12:00–16:00 and the restored care ran 08:00–12:00. A reviewed-version database that had already signed overlapping care and sickness was unlocked. Re-signing required correction, then v2 contained only the legitimate payment. The original signed version remained available. |
| MHR-079 | Wednesday’s individual-date form found the Tuesday Night corrected to 11:00–15:00 Wednesday. Taking those hours off removed all cover, left the Daily RN shortfall, and published Unavailable without the private leave category. Open and signed PDFs showed 0 care and 4 compassionate hours, matching a Wednesday Custom control. For Monday attendance corrected to 10:00–14:00, leave from 12:00–14:00 left 2 care and 2 compassionate hours. Cancelling restored the confirmed times. The standalone control paid 3 compassionate hours on an unrostered date and the explicit work-and-annual-leave control paid 4 care plus 4 annual. An existing editable standalone compassionate booking could be linked to its corrected duty through Amend booking. |

Run `npm test` for the 156 automated tests. From the extracted source directory, `python test/browser/findings.py --review12` exercises both findings and reads the figures from Chromium-generated payroll PDFs. The default PostgreSQL browser suite also runs the earlier cases, including MHR-076–077. Pass the standalone HTML filename for the phone-preview regressions.

# Prior test release 1.19.3-test.2

The test branch started at the reviewed 1.19.3-test.1 commit `5c6f69e80b713bb10926f93c460a6530ddd56d5d`. BUILD.txt identifies the resulting commit. All acceptance writes used disposable fictional accounts and records.

| Finding | Acceptance evidence |
|---|---|
| MHR-076 A | After Payroll recorded whole-shift sickness or compassionate leave, a second Monday assignment at 11:30–12:00 was refused in Add shift and on the server. Day view showed no confirmed interval. Open and signed Chromium PDFs showed 11.5 scheduled absence hours and zero care in week one, with zero in subsequent weeks. A separate annual leave credit alongside an Early retained seven care and seven leave hours. A database prepared by the reviewed code reproduces both overlapping allocations. Its editable records now retain the corrected Monday duty using the saved sickness attendance or the recorded transition into compassionate leave in audit. |
| MHR-076 B | A corrected Sunday Night through Monday 1 February was protected after signing February for both Payroll sickness and planner sickness. Opening the assignment from the original Saturday Day view or its corrected Sunday cell showed the February lock. Both direct withdrawal requests were refused. Audit detail and the filtered CSV agreed on the event ID, person, shift, manager and lock explanation for 1 February. A search on 2 February excluded the event. Private reasons were omitted. Reload preserved each shift, absence and signed report. An authorised unlock allowed ordinary withdrawal while retaining the signed version. |
| MHR-077 | After republication, the manager saw Monday 11:00–15:00 as sick, staff saw the same times as Unavailable, and Sunday showed no absence for that duty. No cover counted. The original week received 11.5 sick hours once. Cancelling restored Monday's four care hours in the planner, payroll and fresh staff issue. Reviewed-version publications retained their original contents and display. |

Run `npm test` for the 153 automated tests. The new PostgreSQL manager and staff workflow runs with `python test/browser/findings.py --review11`. Use `--review10` to rerun MHR-071–074 and supply the standalone HTML filename to rerun the phone preview, including MHR-075's normal and delayed audit responses. The PDF checks read the weekly figures from Chromium's rendered output.

# Prior test release 1.19.3-test.1

The test head matched the reviewed 1.19.2-test.5 commit `96de7c872daf1c914ea01f1a990e75e8055e75ae`. BUILD.txt gives the resulting test commit. The checks used fictional profiles, disposable PostgreSQL records and separate manager and staff browsers.

| Finding | Verified behaviour |
|---|---|
| MHR-071 | Daily cover counted the ordinary Sunday Night once on Sunday. Correcting it to Monday 01:00–08:00 gave Sunday 0 of 1 RN and Monday 1 of 1 in Day view, Staffing checks and both new publication histories. The Night shortfall on Monday lasted until 01:00. The signed PDF retained seven hours in the originating week. |
| MHR-072 | The manager and newly issued staff grids showed Sunday 20:30–01:00 next day and Monday 03:00–08:00. Monday Day view retained 00:00–01:00 and 03:00–08:00. Signed payroll credited 9.5 hours once. The 23:30-finish control paid eight hours. Existing issues created by the reviewed build retained their original display and stored contents. |
| MHR-073 | Configured and explicit routes recorded 4/1 for the four-hour signed handover and 4/2 for the five-hour re-sign, on both viewing and printing. The open and unlocked cases recorded open and unlocked/4 respectively. Dated, person-filtered CSV and audit detail agreed on the record, event ID and manager. The original signed v1 snapshot and its four-hour PDF remained available after re-signing. |
| MHR-074 | The manager submitted Monday 04:00 from Payroll. The February lock refused the departure. Stored attendance and the signed snapshot matched their pre-attempt values. Filtering by person, shift and 1 February found the same private-reason-free blocked event in detail and CSV, with the manager and payroll-lock explanation. The 2 February search excluded it. The booking cancellation regression and standalone preview also passed. |
| MHR-075 | The phone-preview test waits for the event ID before reading the detail. The ordinary response and a deliberately delayed 200 ms detail response produced the same booking rejection ID and matched the downloaded CSV. The checks also compare the dates, person, manager, shift, lock explanation and privacy. |

Run `npm test` for the 150 automated tests. The PostgreSQL browser suites `python test/browser/findings.py --review10` and `--review9` exercise the new findings and MHR-066–070. Supply the standalone HTML filename to run the phone-preview regressions, including the delayed audit detail. The browser payroll checks read values back from Chromium-generated PDFs.

# Prior test release 1.19.2-test.5

The test head matched the reviewed 1.19.2-test.4 commit `36781201b2c74c8ff7a7c78bdc0d22215c02f15a`. BUILD.txt identifies the resulting commit. Acceptance used fictional staff, separate manager and staff Chromium sessions, disposable PostgreSQL databases and fresh standalone preview storage.

| Finding | Acceptance evidence |
|---|---|
| MHR-066 | Payroll defaulted the departure to the corrected Monday. After reload the manager and staff saw Sunday 20:30–23:30 and Monday 01:00–04:00. Staff saw Unavailable from 04:00–08:00. Open and signed PDFs paid 6 care + 4 sick hours in the original week. In the planner, selecting Monday on the corrected daytime Split recorded 09:30–11:30 sick. Open and signed PDFs paid 4 care + 2 sick hours. Both corrections appeared in dated audit details and CSV. The planned-times choice, independent exceptional credit and signed-period lock were checked separately. |
| MHR-067 | A firm six-hour agreement blocked the corrected eight-hour duty, preserved the preceding issue, and allowed corrected duties of four and exactly six hours. A preference allowed eight hours with a warning. With Monday wholly sick and Tuesday working, a one-shift, six-hour limit allowed publication. Staff saw Monday unavailable and Tuesday 08:00–12:00. Signed and printed payroll retained 4 care + 4 sick hours. |
| MHR-068 | The Daily gap opened the shift editor for the eligible activity coordinator. Saving 10:00–14:00 within their firm working window gave 1 of 1 after reload. A separate Early gap requiring full-interval cover still rejected the unsuitable assignment. |
| MHR-069 | For annual, compassionate and maternity whole-week leave, Sunday 20:30–23:30 and Monday 01:00–08:00 showed the leave category to the manager and Unavailable to staff. Day view showed zero cover. Open and signed PDFs credited 35 leave hours once. Cancelling restored both duties. Keeping annual-leave shifts paid 10 care + 35 leave. An editable booking created on test.4 retained the corrected Monday duty after upgrade and republication. Its previous staff issue retained the original display. |
| MHR-070 | Cancelling the corrected Split sickness was refused after signing the period beginning 1 February 2027. The saved booking and signed snapshot matched their pre-attempt values. Filtering by person, shift and 1 February found the same blocked event ID in audit detail and downloaded CSV, with the manager and payroll-lock explanation. A 2 February filter excluded the event. The standalone phone preview passed the same checks. |

Run `npm test` for the 142 earlier tests and five new regressions. Run `python test/browser/findings.py` for the full manager and staff browser suite, `--review9` for these five findings, or `--review8` for MHR-060–065. Supplying the standalone HTML filename runs the phone-preview checks. Browser payroll tests render Chromium PDFs and read the figures back with Poppler. Physical printing is outside these checks.

# Prior test release 1.19.2-test.4

The clean test branch started at the reviewed 1.19.2-test.3 commit `af8f73d7be8674f9cc184e1ee81841a2f5138fa8`. BUILD.txt gives the resulting test commit. Acceptance runs used fictional profiles, disposable PostgreSQL databases and fresh standalone preview storage.

| Finding | Result |
|---|---|
| MHR-060 | Opening the corrected Monday duty selected Monday. The preview, stored interval and dated audit agreed on Monday 03:00–04:00. Sunday retained 20:30–23:30. Monday retained 01:00–03:00 and 04:00–08:00 with a 0 of 1 RN shortage during the sick hour. The staff issue marked it Unavailable and the manager saw Sick leave. Open and signed PDFs showed 9 care + 1 sick = 10 hours in the starting week. Explicitly selecting the original planned date also saved and could be cancelled. The phone preview retained the corrected date through reload. |
| MHR-061 | Shortening the RN’s plan by 15 minutes predicted attendance review and 0 of 1 RN for 07:30–14:30. Cancelling preserved recorded attendance. After saving, Day view and Staffing checks showed the predicted gap. Reconfirming 07:30–14:30 restored cover. |
| MHR-062 | Recording the 11:30 departure from an extended Custom shift showed the active RN requirement and a 12:00–14:00 shortage. Day view agreed after reload. The other RN retained cover until 12:00. With an additional RN covering the extension, the preview and saved rota had no new shortfall. |
| MHR-063 | Corrected daytime work published normally. Changing the actual duties to Sunday 20:30–23:30 and Monday 01:00–08:00 kept the factual attendance, showed the employee and both intervals, and blocked both weeks under the firm Night restriction. Prior issues retained their contents. Changing the restriction to a preference allowed both weeks to publish with an advisory. |
| MHR-064 | Whole sickness marked both dated Split duties as sick on the manager grid and Unavailable on the staff issues. Neither interval supplied cover. The signed PDF paid 0 care + 10 sick hours in the starting week. After unlocking and cancelling, both duties supplied care again and the earlier signed version retained its figures. |
| MHR-065 | Two fictional stored requests were loaded from a database created by the reviewed build. Both dates of the overnight request and the same-day control displayed Requested in new staff issues. They supplied zero confirmed cover and pay. Saving the overnight request through the ordinary shift editor and republishing removed the label and paid 10 care hours once. The reviewed build’s earlier issues retained their original contents. |

Run `npm test` for the 136 prior tests and six new regressions. Run `python test/browser/findings.py` for all manager and staff journeys, `--review8` for this release’s findings, or supply the standalone HTML filename for the phone preview. Browser payroll checks read the values back from Chromium-generated PDFs using Poppler. Audit checks compare the detail with a downloaded filtered CSV.

# Prior test release 1.19.2-test.3

The starting test commit was `beb66e13da8353e41fb177607e1e328d048172bd`. All 47 tracked files matched the reviewed 1.19.2-test.2 ZIP. BUILD.txt identifies the new test commit. All test writes used disposable fictional records.

| Finding | Acceptance evidence |
|---|---|
| MHR-053 | Following bounded sickness, the manager and newly issued staff weeks showed Sunday 20:30–23:30 and Monday 01:00–03:00 / 04:00–08:00. The manager could identify 03:00–04:00 as sick leave. Staff saw Unavailable for that hour. The signed PDF paid 9 care and 1 sick hour in the starting week. A first duty ending at exactly midnight stayed on Sunday. Two issues produced by the reviewed build retained their original records and display until republication. |
| MHR-054 | Both overnight Split patterns triggered the Night restriction. The firm rule blocked allocation, a move, a week copy and publication. A same-day Split saved. A preference allowed publication and appeared in the issue warnings. |
| MHR-055 | A firm agreement effective only on the originating Sunday blocked both weeks' issue dialogs. The warning identified the person, assignment date, type and clock times. Both prior issues survived. Changing the restriction to a preference let each week be issued with its advisory. |
| MHR-056 | Both early departures restored care only from 10:30–12:30 with 2 sick hours. Adding the allowance while sick produced 5 total hours. Removing it produced 4. Reloaded handovers and signed PDFs agreed. The current reason stayed with the approved allowance. Audit detail and CSV showed the pay change before departure and kept the free-text reasons private. |
| MHR-057 | A Saturday assignment corrected to Sunday and Monday appeared under both working dates on the manager grid, Day view and fresh staff issues. The signed report paid 10 care hours once in the original week. The actual-hours event and its CSV were found on Saturday, Sunday and Monday. Earlier staff issues retained their recorded contents. |
| MHR-058 | After the workshop moved and the original attendee was archived, the original Monday showed Attended, 09:00–10:00 on both grids. Only the second attendee belonged to the rescheduled booking. The archived person was absent from the rescheduled and empty subsequent weeks. Reconciliation and signing paid the original training hour once. |
| MHR-059 | The locked Night withdrawal was found under the employee on 27 and 28 December 2026. The rejected week copy was found under the affected employee and original shift reference on 14 and 28 December. Each pair of searches returned one matching event ID in detail and filtered CSV. The unrelated 21 December search excluded both. The manager attribution and payroll-lock explanations survived reload on PostgreSQL and in the phone-sized preview. Rejections left rota records and the signed version intact. |

Run `npm test` for the 129 existing tests and seven new regressions. With Chromium, Python Playwright and Poppler installed, run `python test/browser/findings.py` for the full browser suite or use `--review7` for these findings. Pass the standalone HTML path to repeat the phone preview checks. The new upgrade case creates its original PostgreSQL database from the reviewed commit in the supplied Git bundle. PDFs were rendered by Chromium and their figures read back using Poppler.

# Prior test release 1.19.2-test.2

The test branch started at the reviewed commit `59fc43c09bd5b17fd2c1dc206b55ccf816ea72b4`. BUILD.txt identifies the resulting commit. All acceptance runs used fictional accounts and disposable records.

| Finding | Verified outcome |
|---|---|
| MHR-048 | Whole-week annual, compassionate and maternity leave each produced zero care, 35 leave and one exceptional hour. The daily RN check showed 0 of 1 and the issued staff rota showed Unavailable. Keeping existing shifts on annual leave produced 44 hours. Cancellation restored 07:00–15:00 and its allowance. An editable booking from test.1 was repaired on upgrade. A previously signed 37-hour handover retained its figures and its earlier staff issue survived. Unlocking and signing again produced a distinct 36-hour version. |
| MHR-049 | Cancelling sickness restored only 10:30–14:30 care. Approving one exceptional hour while sick produced five total hours after cancellation. Removing the allowance while sick produced four. Both had zero sick hours. The stored allowance reason, the sequence of the audit events and the redaction of reasons in the downloaded CSV were checked. |
| MHR-050 | The manager allocated Sunday 20:30–23:30 and Monday 01:00–08:00, copied the week, and recorded those same hours by shortening the first part of a previously allocated Split. Both civil days showed their respective intervals on the reloaded rota and staff issue. The 90-minute break was uncovered. The starting week paid ten care hours. Audit search found both dates. Overlaps, contradictory date choices and spans over 24 hours were rejected. |
| MHR-051 | After archive, reload and republication, the manager’s Monday grid, Day view and staff issue all showed 08:00–09:00. The signed handover paid the hour once in the starting week. The earlier issue retained its contents and an attempted new allocation was blocked. |
| MHR-052 | The rejected Night move remained searchable by MH002 on 3 and 4 January 2027 and MH003 on 14 and 15 February under one event ID. The intervening 19 January search excluded it. The separate Monday attendance correction was findable on the signed date of 8 February. Audit details and filtered CSV matched on event ID, shift reference and affected dates. Both cases retained the acting manager and payroll-lock explanation, and the rota and signed period compared equal before and after. The standalone preview also retained the rejections through reload, audit search, detail and CSV download. |

Run `npm test` for the 124 existing tests and five new regressions. Run `python test/browser/findings.py --review6` for these five acceptance journeys or omit the option to run all manager and staff browser cases. Supply the standalone HTML path to repeat the phone-sized preview checks. Upgrade tests use the packaged Git bundle. Open and signed handovers were printed to PDF in Chromium and their values were checked using Poppler. Physical printing and off-machine recovery were outside these checks.

# Prior test release 1.19.2-test.1

Test branch parent `ff2105a91977e5a7712bc22e71a0cdf436e94b88` matched all 43 tracked files in the reviewed 1.19.1-test.3 package. BUILD.txt gives the new commit. This release uses the existing test application and data format.

| Finding | Acceptance evidence |
|---|---|
| MHR-040 | The withdrawal dialog showed the 10:00–12:00 RN gap, 0 of 1, and 2 care + 1 exceptional = 3 hours removed. Cancel preserved the rota and pay records. Confirm and reload gave the predicted Day view and zero pay. A Sunday Night correction identified only the affected Monday 01:00–03:00 interval. |
| MHR-041 | Both actual time pairs survived reload. Day view and the newly issued staff grid showed 08:00–10:30 and 14:00–16:30. The handover paid 5 care hours. A separately approved 0.5 h brought the signed and printed total to 5.5 h. The original plan and the audit change with both intervals were verified. |
| MHR-042 | Cancelling sickness entered in Payroll restored the complete stored 10:30–14:30 attendance record and its allowance reason. The open, signed and printed reports had 4 care + 1 exceptional = 5 hours. Historical sickness without a saved original retains the manual reconciliation message. |
| MHR-043 | The whole-sickness preview showed the prior 07:00–15:00 extension being replaced. The employee had zero cover and the staff issue showed Unavailable. Signed payroll and PDF had 0 care + 7 sick + 1 exceptional = 8 hours. After unlocking, cancellation restored the original 8 care + 1 exceptional. A bounded absence retained both half-hours of care. The issued week and signed v1 retained their earlier values. Existing editable whole-sickness records with a retained original can be repaired on load or unlock. |
| MHR-044 | Two attended 22-minute Friday workshops left zero care and zero weekend credit. Open and signed PDFs showed 30 minutes training and 30 minutes total. Leaving a 16-minute care interval produced 15 minutes care, 15 weekend minutes and 45 minutes total. The existing independent paid-training override tests also passed. |
| MHR-045 | The manager allocated and copied a Sunday Split of 20:30–00:30 and 01:00–08:00. Monday Day view preserved the half-hour break. The issued staff rota showed both parts and signed payroll paid 11 h to the original week. Same-day timing, an interval ending exactly at midnight and rejected overlaps have regression coverage. |
| MHR-046 | A rejected attendance change was found by person, workshop date and course reference. Both attendees' filtered searches, details and CSV found the same blocked group amendment with its lock explanation. The stored attendance and signed snapshot compared equal before and after both attempts. |
| MHR-047 | The Training panel named both people initially, then only the person still awaiting reconciliation. After exact 09:00–10:00 attendance for one and absence for the other, the warning cleared. Reopening the signed period's session showed the resolved state. |

The Node suite contains the 119 original tests and five additional regressions. Browser acceptance uses disposable PostgreSQL databases, separate manager and staff sessions, audit CSV downloads and Chromium-generated PDFs checked with Poppler. The two-manager stale-save check uses separate browser processes. For the eight new workflows run `python test/browser/findings.py --review5`. For all browser cases run `python test/browser/findings.py`. To repeat the standalone checks pass the path of the supplied HTML preview to that script. Run `npm test` for the Node suite.

The Exceptional hours column retains 1.5 hours for an individual with 14 care hours across two weeks, producing a total of 15.5 hours. The all-staff figure was 1.75 exceptional hours and all 50 names appeared in the PDF. Verification covered open and signed reports. Physical printing and off-machine disaster recovery were outside this run. Clock-change pay, agency treatment and supernumerary floor eligibility remain Mary House policy decisions.

# Prior test release 1.19.1-test.3

The handover now shows Exceptional hours as the final column. It uses the exceptional paid credit already recorded in each report. A disposable PostgreSQL test recorded 1 hour in week one and 0.5 hours in week two alongside 14 care hours. Open and signed handovers and their PDFs showed 1.5 exceptional hours and 15.5 total hours. A second recipient’s 0.25 hours brought the all-staff exceptional total to 1.75. The standalone preview showed the same weekly and period values.

# Prior test release 1.19.1-test.2

This test release started on a clean `test` branch at `79aa6217d5ca0ddf96a8304cbe8d236318c5b53c`. The reviewed 1.19.1-test.1 ZIP matched SHA-256 `4cca30dfdbb1f1ce84e4b7cf5c3440a656dbd107ed2d3f9d5d7836aa786931aa`. BUILD.txt gives this release’s full test commit.

| Finding | Result and evidence |
|---|---|
| MHR-030 | An actual Sunday extension into Monday blocked sign-off for untimed Monday attendance. Entering 00:00–02:00 gave 4 h care and 2 h training. Entering 03:00–05:00 in the control gave 6 h care and 2 h training. Reloaded manager reports, signed period totals and rendered PDFs agreed. |
| MHR-031 | Both absent trainees had the full Early available and zero attendance. The approved hour gave 7 h care and 1 h paid training. The unpaid control gave 7 h care alone. Both signed handovers and PDFs matched. |
| MHR-032 | Saturday’s RN assignment, worked Sunday 20:30 to Monday 08:00, covered the full carry-in. Shortening it to 06:00 left the 06:00–08:00 gap. Both weekly publication checks and Monday Day view agreed. The original payroll week retained the care hours. |
| MHR-033 | A Friday morning Custom shift worked 15:00–19:00 earned 4 h care and 4 h weekend. The 13:00–16:00 correction earned 2 h weekend, and the morning correction earned zero. Open, signed and printed reports were checked. Regression cases cover Split, a changed Late start and the named Early rule. |
| MHR-034 | Dropping a shift edit response after commit recovered revision 2. Dropping a request before commit recovered revision 3. Each edit had one completed audit event. A second manager’s stale save was blocked and the first manager’s times survived. The standalone phone editor also recovered revision 2 once. |
| MHR-035 | The working grid and next staff issue displayed the corrected workshop title. Staff saw the prior title until republication. Moving the workshop with attendance retained on the original day preserved times, paid override, context and attendance history. The earlier snapshot retained its title. |
| MHR-036 | A Monday 04:00–08:00 sickness attempt on Sunday Night was blocked by the signed period. The person, Monday and originating shift found the event and its lock explanation in details and CSV. Tuesday excluded it. The rota and signed snapshot matched their pre-attempt state. |
| MHR-037 | Monday, Tuesday and Sunday each returned the same override ID and seven-day span. The next Monday excluded it. A database created with the reviewed commit passed the same manager search and CSV checks. Upgrading rebuilt the date index and preserved the original event payload and ID. |
| MHR-038 | Changing only the exceptional-credit reason created one staff-linked outcome on the shift. Details and CSV contained a change indicator. The private reasons were absent. The signed and printed total included the one-hour payment once. |
| MHR-039 | Two Morgan Test shift edits exported with separate permanent profile IDs matching the event details. Group export retained both IDs and correctly escaped a quoted title. An older event without staff attribution exported a blank ID field. A staff account was denied export. |

Verification uses 119 packaged Node tests, including the preceding 109. The separate browser suite covers the PostgreSQL manager and staff journeys, the previous acceptance cases, a reviewed-version upgrade, audit exports and PDF text. The standalone phone-sized suite covers interrupted writes, publication, partial sickness and shift-edit recovery with simulated accounts. All writes use disposable fictional records. The application’s print action and rendered PDFs were tested.

To reproduce, extract the complete ZIP, leave the Git bundle beside the source directory, and run these commands from the source directory with the dependencies in README.md and Chromium, Python Playwright, Git, tar and Poppler installed.

```sh
npm ci
npm test
python test/browser/findings.py
python test/browser/findings.py ../Mary_House_Rota_Preview_1.19.1-test.2.html
```

Use `--review4` on the PostgreSQL browser command to run just the MHR-030 through MHR-039 journeys. Clock-change pay, agency treatment and supernumerary floor eligibility remain decisions for Mary House.

# Prior test release 1.19.1-test.1

The source was the clean test branch at `ce9aa8cfb22d92495a0d67153ed224cae7613394`, version 1.19.0-test.2. The reviewed ZIP matched SHA-256 `f6a2754c494473c156a7fa4424fd5c5ebe0d4189831d137f63050fb741df0637`. BUILD.txt identifies the release commit. Tests used fictional accounts, temporary PostgreSQL clusters and separate browser contexts. Live remains at 1.19.0.

| Finding | Result and evidence |
|---|---|
| MHR-021 | Both manager forms calculated two hours of care and two hours sick following a 12:30 departure. The independent one-hour credit survived. Day view, the issued staff week, signed handovers and PDF checks agreed. Cancelling restored five care hours plus the credit. A bounded absence retained recorded work after return. A migration regression checks that an identifiable older departure is repaired once and an ambiguous older booking requires review. |
| MHR-022 | A conflicting departure named both shifts. Cancelling leave that would overlap separate attended training named the session. Both PostgreSQL requests were blocked and auditable. Reloaded individual handovers and PDFs retained 7 care + 7 annual leave and 6 care + 1 training + 1 annual leave respectively. After resolving each conflict the edit succeeded. Earlier sign-off guards remain covered. |
| MHR-023 | Booking, shortening and cancelling Sunday time off left the only worked hour on Monday morning. Both manager weeks, Day view, the issued staff grids, audit date search and Sunday Night payroll attribution were checked, including the bounded sickness route. New snapshots use the corrected display. A regression verifies that a version-five issue still renders as issued. |
| MHR-024 | The destination-date role controls allocation, move and copy. An archived RN could not be added and the manager saw 0/1. An active RN could cover the Early despite a subsequently archived future role. Moves and copies crossing the role change were checked in PostgreSQL. The historical role was checked separately. |
| MHR-025 | The ordinary Amend training form preserved both separate and on-duty contexts on a title change. The separate session still blocked an overlapping Early. The domain test also checked a legacy session without an explicit context. A genuine context change appeared with its old and new values in the affected-person audit detail and CSV. |
| MHR-026 | Pending training reserved its hour. Absence allowed a second 09:00–10:00 session. For 09:15–09:45 partial attendance, both adjoining quarter hours saved and a 09:30–09:40 overlap was rejected. After reload, payroll showed six care hours and one training hour, with the corresponding cover intervals. |
| MHR-027 | Chromium dropped a publication or training POST response after the database committed. Retrying returned one result and the original version. Dropping the request before commit allowed the retry to create one booking. Refresh recovered the committed publication reference. PostgreSQL tests checked concurrent identical submissions, restart, a stale second manager, changed payload rejection and rollback when the receipt write failed. A staff account was denied receipt access. The standalone preview also recovered a lost response. |
| MHR-028 | A fictional account was created, its linked profile renamed and the account deactivated. Searching the current name and stable person ID found the deactivation. Details and CSV agreed. The creation event retained the original name and the same account ID. |
| MHR-029 | On independent fresh databases, a first archive recorded one change from active to archived and a first rename recorded one name change. Creating a new role then recorded one creation. Manager Settings, audit details, filtered CSV and a PostgreSQL regression checked the event counts. |

The Node suite has 109 tests, including the original 100. The browser runner retains the original MHR-001 through MHR-020 journeys and their upgrade and print checks. Run `npm test`, `python test/browser/findings.py` and `python test/browser/findings.py ../Mary_House_Rota_Preview_1.19.1-test.1.html` from the extracted source folder. Chromium, Python Playwright and pdftotext are required for the browser tests. The Git bundle beside the source supplies historical fixtures.

Clock-change pay, agency treatment and supernumerary floor eligibility still require Mary House decisions. The preview simulates accounts in browser storage. Permissions and durable audit evidence were checked on PostgreSQL. Physical iPhone rendering and physical printing remain unverified.

# Prior test release 1.19.0-test.2

The reviewed source was branch `test`, commit `9672a723356c708c33c6501af15d85b58f102b60`. Its complete ZIP matched SHA-256 `68bd4dd91634e5c7e4098013031e1058a03fd561de4ca42c82026e561d7510f2`. The test branch had no intervening changes. BUILD.txt identifies this release commit and the included Git bundle retains the reviewed revision. All records used for acceptance were fictional and local.

| Finding | Result | Verification |
|---|---|---|
| MHR-013 | Restoring care with blank or explicit times identifies both conflicting shifts and preserves the records. Sign-off also rejects pre-existing double care. An authorised pickup alongside leave has 7 h care and 7 h leave. | Manager adjustment, reload, signed handover and printed PDF. Domain regression also supplies a pre-existing conflict to sign-off. |
| MHR-014 | An Early RN deficit remains 07:30–14:30 with nobody counted through leave booking, amendment, cancellation and signing. A different eligible RN from 10:00–12:30 clears only those minutes. | Manager Day view, counted list, PostgreSQL and eligibility regression. |
| MHR-015 | Both sickness forms show and save 10:30–12:30 care and 12:30–14:30 sick with the existing one-hour credit. Cancellation restores four care hours, the credit and its reason. | Both manager forms, grid, Day view, newly issued staff week, handover and PDF. Also exercised in the standalone phone-sized preview. |
| MHR-016 | Actual 08:00–09:00 entered against Monday Night requires the start date. Selecting Tuesday shows the work on Tuesday, finds the audit event there and keeps payroll attribution on the original Night. | Manager and staff planners, reload, day view, PDF and audit. A Sunday–Monday regression checks overlaps, period boundaries and attribution. |
| MHR-017 | Legacy records recover 2 h care, 2 h annual leave and the separate 1 h credit with its reason. Restart preserves the 5 h total. A signed record is repaired on unlock, and the original signed snapshot remains available. | Databases created by 1.18.1, upgraded directly and through the reviewed build. Checked editable and locked cases, restart, re-signing and the stored credit reason. An upgraded manager session printed both the original and repaired versions after reload. |
| MHR-018 | A confirmed training absence allows the Early, with 7 h care, zero training and normal cover after reload. Pending separate training and the actual portion of partial separate attendance still reserve the interval. | Manager Training and Add shift, PostgreSQL reload, Day view, PDF and partial-attendance regression. |
| MHR-019 | A Monday-only search finds the leave and attendance events for Sunday Night sickness from Monday 04:00–08:00. CSV and event details agree, Tuesday returns neither. | New manager booking, indexed search and exported CSV. Upgraded a database holding reviewed-version events and compared the immutable raw rows and event IDs before and after. |
| MHR-020 | Wednesday morning shows 00:00–08:00 from Tuesday Night separately from the evening Night. Monday also shows the Sunday carry-in. Opening either morning warning reaches the correct Day and 00:00–08:00 shift editor. | Chromium with a controlled London date on Wednesday and Monday, and checks that no elapsed civil day appears. |

The complete Node suite has 100 tests, including all 93 from the reviewed package. The original browser acceptance cases remain in the suite. Fixtures exercise PostgreSQL transactions, two managers editing one shift, role permissions, payroll locks, historical versions, indexed audit and CSV. Print verification reads the generated PDF and compares its weekly figures with the handover. Phone checks use a Chromium viewport. Physical iPhone rendering and physical printing have not been verified.

To repeat, extract the whole ZIP, retain the Git bundle alongside the source folder, and run `npm ci` and `npm test` there. Git and tar are required for the historical fixtures. With Python Playwright, Chromium and Poppler’s pdftotext installed, run:

```sh
python test/browser/findings.py
python test/browser/findings.py ../Mary_House_Rota_Preview_1.19.0-test.2.html
```

For an older payroll departure that discarded the previous attendance and paid credit without saving an original, the app cannot automatically reconstruct the missing figures. The cancellation screen flags this case for manual reconciliation. Previously issued reports and planners keep their issued values. Clock-change pay, agency treatment and supernumerary floor eligibility remain for Mary House to decide.

# Prior test release 1.19.0-test.1

## Release scope

This release is on the local Git branch `test`. Its parent reproduces the source in `Mary-House-Rota-1.18.1-Complete.zip`, SHA-256 `a4da899baacec8fecd65c6f692aede0f6eb6db7f9ebd49beb84512355095912a`. The reviewed archive supplied no commit identifier. Every packaged source file matched the available working copy before editing. The Git bundle in the ZIP retains both the baseline reference and the new test branch. BUILD.txt identifies the packaged commit.

The test server uses port 5174, embedded PostgreSQL port 55440, a separate data directory and a test-specific session cookie. The standalone preview uses separate browser storage. All acceptance writes used disposable records. Hady's explicit authorisation is required for a live release.

## Acceptance evidence

| Finding | Verified result | Evidence |
|---|---|---|
| MHR-001 | Annual leave from 12:30 to 14:30 applied to recorded care from 10:30 to 14:30 leaves 10:30–12:30 cover, two hours of care and two hours of annual leave. Cancellation restores four hours of care. | Manager payroll adjustment, leave booking, civil-day availability and shortages, staff publication, individual handover and print preparation. Domain tests also exercise the upgrade of a legacy editable booking. |
| MHR-002 | A regraded RN leaves the same 07:30–14:30 shortage, with zero of one and nobody counted, before signing, after signing, after unlocking and after re-signing. The shift pays seven hours. Restoring the RN role resolves the shortage. | PostgreSQL, manager planner warning, Day view and counted staff, signed and open payroll calculations. |
| MHR-003 | A moved workshop retains its original attendance date. A conflicting second workshop is rejected. A care extension into separate training is rejected. The signed handover has seven hours of care, one hour of training and one hour of overtime against a seven-hour contract. | PostgreSQL writes, weekly totals, signed reports and print preparation. A regression fixture with conflicting legacy attendance cannot sign. Existing reasoned paid overrides still pass the packaged tests. |
| MHR-004 | The ordinary adjustment handler rejects changes to pay entries owned by either standalone leave or leave credited alongside work. Two bookings amended from seven to 3.5 hours produce seven hours of leave in total. | PostgreSQL manager requests and reloaded booking keys. The domain test also checks care stays at seven hours. |
| MHR-005 | A newly published week shows booked learning before reconciliation. An absence restores the available shift. A 09:15–09:45 attendance leaves availability from 09:00–09:15 and 09:45–10:00. | Manager attendance form, republication and separate staff login at a phone viewport. A version-three publication retains the original training display. |
| MHR-006 | A role with zero staff profiles shows all seven Early shortages. Monday Night remains a single weekly shortage. The Monday Day view and editor use 20:30–00:00, and Tuesday uses 00:00–08:00. | Chromium weekly planner, Day view and both Add shift forms. |
| MHR-007 | Both dates of a moved shift find the same event. Intervening dates stay out. Both occupied dates of a Saturday Night find one event. An unlock ending 29 November has the right last day and links to a subsequent edit affecting that period. | Indexed PostgreSQL search, audit detail and CSV result sets. A legacy-data regression rebuilds search dates and preceding-unlock links while retaining the original stored events. |
| MHR-008 | Editing the finish from 14:30 to 13:30 records the time change and the attendance transition from clear to requiring review with one operation ID. | Manager shift editor and affected-person audit search. A database trigger injected a failure on the second event. Both records and both events rolled back. |
| MHR-009 | Declining the discard prompt retains the edited time and records zero completed Day views. Opening Day records one. A lost receipt retries safely, and a tab read interrupted before its write recovers. | Chromium dialog, interrupted requests and PostgreSQL event counts. |
| MHR-010 | Related operation reaches the summary and all 26 shift events. Their 27 IDs match the full filtered CSV in order. The manager stays on the second search page. | Chromium audit search, related detail, pagination and downloaded CSV. |
| MHR-011 | After a successful leave booking, training booking, publication or sign-off, a failed refresh shows a saved confirmation and offers a reload. Recovery issues no second write. A genuinely rejected publication retains the editable form and explains the missing reason. | Chromium interrupted only the refresh after each successful decision. The fixtures check stored counts, signed version and staff issue. |
| MHR-012 | Failure of the first preview storage write leaves zero shifts and zero successful Add shift events. Allowing that write commits the shift, operation ID and event together. Two identical retries after reload leave exactly one of each. | Chromium, separate standalone HTML, phone viewport, browser-storage fault injection and reload. |

The original 84 packaged tests run alongside nine new Node regression tests. Additional browser checks covered competing manager edits, audit-write rollback, staff access denial, signed-period locks, CSV export, append-only audit history and desktop and phone-sized rendering. Printed handovers were prepared through Chromium. Physical printing and physical iPhone testing remain unverified.

## Repeat the checks

From the extracted source folder, run `npm ci` and `npm test`. The Node suite creates its own local PostgreSQL fixtures. To run the additional browser checks, install Python Playwright, Chromium and Poppler's pdftotext. Run:

```sh
python -m playwright install chromium
python test/browser/findings.py
python test/browser/findings.py ../Mary_House_Rota_Preview_1.19.0-test.1.html
```

The browser test starts its own server, clears DATABASE_URL from that child process, allocates temporary local ports and deletes the disposable cluster at the end. It accepts CHROMIUM_PATH for an installed Chromium executable. The standalone check uses a fresh browser context.

## Decisions for Mary House

Clock-change pay, agency treatment and supernumerary floor eligibility remain open. The test uses the existing configured calculation and staffing rules. It makes no decision on those three policies.
