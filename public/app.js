import {contractHoursTimeline, recentSettingDays, shiftNameTimeline, shiftTargetTimeline, shiftTimeTimelines,
  staffRoleTimeline, weekendHoursTimeline} from "./settings-timeline.js";
import {weekShiftNames} from "./shift-names.js";
import {readAgencyDirectory, agencyNameKey, bookingAgencyId} from "./agency-directory.js";
import {roleIconGroups, roleIconLabels} from "./role-icons.js";
import {uiIcon, setButtonLabel} from "./ui-icons.js";
import {installCardStatuses, plannerCard, trainingCard, cardLine, detailSection, detailTimeline, cardIcon, cardKey, plannerLegend, leaveStyles, styleOf} from "./planner-card.js";
import {weekFromQuery, dayFromDateInput, isoDay, dayOfMinute, weekOfDay, minuteOfDay, wholeMinutesFromHours, shiftTimeRange} from "./rota-time.js";
import {groupTrainingAttendance, hasUnpublishedChanges} from "./published-planner.js";
import {installRoleReordering} from "./role-reorder.js";
import {comparePlannerStaff, installStaffPickers, staffSearchMatcher} from "./staff-picker.js";
import {
  roleList, orderedPlannerRoles, savedOverviewRoles, roleTitle, isArchived,
  roleName,
  contractAt, contractPatternAt, contractTerms, updatedContractChanges,
  agreementConflicts, agreementAllowsAllKinds,
  sicknessWeeks, sickPeriodOn, sicknessTiming, departureSuggestion, weekLeaveDuties, leaveDutyOn, individualLeaveTiming,
  absenceOutcome, leaveBookingContext, annualTimeOffWithSickness,
  datedLeaveRows, bookingFor, bookingRowShift, bookingLockedPeriod, weekBookingRows, attendanceBeforeSickness,
} from "./workforce.js";
import {
  applyDecision, agencyStatuses, agencyPerson, agencyOnDuty, agencyCover, agencyBookingLock, agencyRequestsForGap,
  reopenedPeriod, payrollOverlap, nextPayrollStart, gapShiftDay, annualPickup,
  floorTraining, plannerSessionCards,
  unknownLearning, attendanceNeedsTimes, conflictingAttendance, withdrawalImpact, overrideWithdrawalImpact, shiftStaffingImpact, projectedShift,
  hasAttended, attendanceEvent, attendanceFacts, paidTrainingMinutes, attendanceTitle, projectTrainingAttendance, trainingSickImpact, roleOn,
  allocationRole, assignedRole, learningActivities, floorCoverExclusion, actualGridDay, absenceDuties, weeklyDirectory,
  timingUnresolved,
  dayAssignments,
  issueConflicts, scheduledAgreementConflicts,
  payrollPeriods,
  payrollIssues,
  periodReport, plannerWeekHours, trainingToReconcile, trainingRemovalCredit,
  clipIntervals, coverRanges, briefDutyTime, cardDates, elapsedLabel, cardTime, dutyTime, absentRanges,
  shiftTrainingCover, plannerTimeRows, plannerTrainingGroups, addedWork,
  overlaps,
  projectActualAttendance, attendanceLock,
  workedEntries, payCreditFor,
  shiftCredit, intervalMinutes, shiftTemplates, payrollLocked, lockedPeriod, shiftLockedPeriod, validWeek,
  sumReportColumns, sessionContext, handoverColumns, handoverRow, handoverRulesVersion, trainingFinish, trainingLockedPeriods, trainingBookingLock, canRecordAttendance, hasRoleTarget,
  leaveTypes, unpaidLeaveTypes, recordedTrainingSickness,
  ranges,
  roles,
  groups,
  shiftKinds, activeShiftKinds, namedShiftKinds, isFixedShiftKind, shiftName, copySourceShifts,
  clock,
  minutes,
  dateAt,
  dateLabel, validDay,
  hours,
  shiftBands, targetBands, shiftRetiredOn, shiftStaffingOverview, activeStaffing, londonDay, quarter, fridayLongMinutes, gapOnDay, femaleTargetFor, matchesStaffingGap,
  targetFor, nextStaffingTargetDay, limitingCoverInterval, hasStaffingTargetOnDay,
  affected,
  validate,
} from "./core.js";
const I = uiIcon;
const shiftLabel = (id,day=week*7) => shiftName(data.ledger,id,day);
function shiftChoiceLabel(id,day) {
  const retirement = data.ledger.shiftTypes?.[id]?.retiredFrom;
  const name = shiftLabel(id,day);
  if (retirement == null) return name;
  return name + (day >= retirement ? " · Retired" : " · Retires "+dateLabel(retirement));
}
function bookingChoices(day, original) {
  return shiftKinds(data.ledger,day).filter(id => !shiftRetiredOn(data.ledger,id,day) ||
    (original?.kind===id && original.day===day)).map(id => [id,shiftChoiceLabel(id,day)]);
}
function refreshBookingTypes(select,day,original) {
  if (!validDay(day)) return;
  const selected = select.value;
  const options = bookingChoices(day,original);
  select.replaceChildren();
  for (const fixed of [false,true]) {
    const group = document.createElement("optgroup");
    group.label = fixed ? "Locked shift types" : "Named shift types";
    for (const [id,label] of options)
      if (isFixedShiftKind(id)===fixed) group.append(new Option(label,id));
    if (group.children.length) select.append(group);
  }
  if (options.some(([id])=>id===selected)) {
    select.value = selected;
  } else {
    const prompt = new Option("Choose a shift type","");
    prompt.disabled = true;
    select.prepend(prompt);
    select.value = "";
  }
}
function noShiftTypes() {
  panel("No shift types available","Rota planning","<p>Create a shift type to book cover.</p>",
    button("Create shift type","newShiftType","plus","btn primary"));
}
const esc = (s) =>
  String(s ?? "").replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ],
  );
const initials = (n) =>
  n
    .split(" ")
    .map((x) => x[0])
    .join("");
const $ = (s) => document.querySelector(s),
  main = $("#main"),
  drawer = $("#drawer");
const short = (d) =>
  dateLabel(d, { weekday: "short", day: "numeric", month: "short" });
const long = (d) =>
  dateLabel(d, { weekday: "long", day: "numeric", month: "long" });

let data,
  week = 0,
  tab = "rota",
  role = "",
  query = "",
  collapsed = new Set(),
  active = null,
  draft = null,
  savedDraft = "",
  originFocus = null,
  toastTimer,
  gridScroll = [0, 0],
  weekMemo = null;
const publicationStatusByWeek = new Map();
const activeStaff = () => data.people.filter((p) => !isArchived(data,p.id));
const getPerson = (id) => data.people.find((p) => p.id === id);
function weekCoverage(sourceWeek=week) {
  const today=londonDay();
  if (weekMemo?.week===sourceWeek && weekMemo.today===today) return weekMemo;
  const details=[];
  const gaps=activeStaffing(data, sourceWeek, segment=>details.push(segment), today).sort(gapDisplayOrder);
  return weekMemo={week:sourceWeek,today,gaps,details};
}
const gaps=()=>weekCoverage().gaps;
function toast(s) {
  $("#toast").textContent = s;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => ($("#toast").textContent = ""), 3000);
}
const api = window.MaryAccess.call;
async function reload() {
  useLoadedRota(await api("rota"));
}
function useLoadedRota(rota) {
  data = rota;
  publicationStatusByWeek.clear();
  if (data.ledger.payrollWindow) {
    payStart = data.ledger.payrollWindow.start;
    periodWeeks = data.ledger.payrollWindow.length;
  }
  weekMemo = null;
}
async function renderNavigatedWeek() {
  render();
  if (!["rota","overview","checks"].includes(tab)) return;
  const box = $("#content");
  box.inert = true;
  box.setAttribute("aria-busy", "true");
  try {
    const latest = await api("rota");
    // A later navigation or save can replace this view before the read returns.
    if (box.isConnected && drawer.hidden && latest.ledger.rev > data.ledger.rev) {
      const focusedTab = document.activeElement.matches(".tabs .active");
      const weekControl = document.activeElement.closest("#prev,#next,#jumpWeek")?.id;
      useLoadedRota(latest);
      render(true);
      if (weekControl) $("#"+weekControl)?.focus({preventScroll:true});
      else if (focusedTab) $(".tabs .active")?.focus({preventScroll:true});
    }
  } catch {
    if (box.isConnected) box.insertAdjacentHTML("afterbegin", '<p class="impact warn" role="status">Showing the last loaded staffing figures. Select this tab again to retry the connection.</p>');
  } finally {
    box.inert = false;
    box.removeAttribute("aria-busy");
  }
}
installRoleReordering(main, async (role, target, position) => {
  if (!collapsed.has(role) || !closePanel()) return;
  try {
    await api("decision", {type:"movePlannerRole", role, target, position, rev:data.ledger.rev, operation:crypto.randomUUID()});
  } catch (error) {
    // The response can be lost after the transaction commits. Reload the authoritative order.
    try { await reload(); render(true); } catch { /* Keep the current view available. */ }
    toast(error.message);
    return;
  }
  try {
    await reload();
    render(true);
    const grip = main.querySelector('[data-role-key="' + CSS.escape(role) + '"] .role-grip');
    grip?.focus();
    toast("Planner role order saved");
  } catch {
    toast("Role order saved. Refresh to load the updated planner.");
  }
});
function button(label, cmd, icon, cls = "btn") {
  return (
    '<button class="' +
    cls +
    '" data-action="' +
    cmd +
    '">' +
    I(icon) +
    label +
    "</button>"
  );
}
let signedIn;
function mast() {
  window.MaryAccess.header($("#mast"),signedIn,week,tab === "settings" ? "settings" : "manager");
}
const countLabel = (n, one, many) => n + " " + (n === 1 ? one : many);
function weekTitle() {
  const d = week * 7,
    a = dateAt(d),
    b = dateAt(d + 6);
  return (
    (a.getUTCMonth() === b.getUTCMonth()
      ? a.getUTCDate()
      : dateLabel(d, { day: "numeric", month: "short" })) +
    " – " +
    dateLabel(d + 6, { day: "numeric", month: "short", year: "numeric" })
  );
}
function metric(icon, value, label, shortLabel, detail, action) {
  const tag = action ? "button" : "span";
  return "<" + tag + (action ? ' type="button" data-action="' + action + '"' : '') +
    ' class="metric metric-' + icon + '" title="' + esc(detail) + '">' +
    '<span class="metric-icon">' + I(icon) + '</span>' +
    '<strong class="metric-value">' + value + '</strong> ' +
    '<span class="metric-label">' + label + '</span><span class="metric-short" aria-hidden="true">' + shortLabel + '</span>' +
    (action ? I("right") : "") + '<span class="metric-detail"> · ' + esc(detail) + '</span></' + tag + '>';
}
function rememberGrid() {
  if (!data) return;
  const sc = $(".scroller");
  try {
    sessionStorage.setItem(
      "mh-grid-rowan-rota-v3",
      JSON.stringify({
        actor: data.actor,
        week,
        query,
        role,
        scroll: sc ? [sc.scrollLeft, sc.scrollTop] : gridScroll,
      }),
    );
  } catch {}
}
document.addEventListener(
  "scroll",
  (e) => {
    if (e.target.classList?.contains("scroller")) rememberGrid();
  },
  true,
);
let currentRead;
function recordRead(view,person,first,last,record) {
  const operation=crypto.randomUUID();
  const attempt=()=>api("view",{view,person,first,last,record,operation});
  const retry=async()=>{
    try { await attempt(); }
    catch (error) {
      if ([401,403].includes(error.status)) return;
      if (document.visibilityState !== "hidden") toast("View history pending. Retrying.");
      setTimeout(retry,5000);
    }
  };
  retry();
}
function recordTab(signature,...args) {
  if (currentRead === signature) return;
  currentRead=signature;
  recordRead(...args);
}
function auditView(view,person,first=week*7,last=first+6,record){
  return api("view",{view,person,first,last,record});
}
let staffSearch = "";
const bookingSearch = {training: "", leave: ""};
let expandedBookingFilters = "";
function staffSearchBox(value, directory = false) {
  return '<label class="searchbox">' + I("search") +
    '<input type="search" aria-label="'+(directory ? "Find staff by name, ID or role" : "Find staff by name or ID")+'" id="search" placeholder="'+(directory ? "Find staff member" : "Find staff")+'" value="' +
    esc(value) + '"></label>';
}
function staffSearchText(person) {
  return person.name+" "+person.id;
}
function rememberSignedReport(handover=null) {
  const navigation=window.MaryAccess.sim ? parent.history : history;
  const report=handover && handoverChoice===handover.record && handover.locked ?
    {actor:signedIn.username,week,person:selectedPerson,version:handover.record} : null;
  if (report || navigation.state?.signedReport) {
    const state={...navigation.state,signedReport:report};
    if (window.MaryAccess.sim) navigation.replaceState(state,"");
    else {
      const url=new URL(location.href);
      if (report) url.searchParams.set("handover",report.version);
      else url.searchParams.delete("handover");
      navigation.replaceState(state,"",url);
    }
  }
}
function weekStatusBadge(period) {
  if (!publicationStatusByWeek.has(week))
    publicationStatusByWeek.set(week,hasUnpublishedChanges(data,week));
  if (publicationStatusByWeek.get(week)) {
    const detail=period
      ? "Payroll locked. This week has unpublished changes."
      : "Publish this week to share these changes on the staff planner.";
    return '<span class="rota-status pending" title="'+detail+'">'+
      (period ? I("lock")+'<span class="visually-hidden">Payroll locked. </span>' : '<span class="status-dot" aria-hidden="true"></span>')+
      'Unpublished changes</span>';
  }
  return period
    ? '<span class="rota-status locked">' + I("lock") + 'Payroll locked</span>'
    : '<span class="rota-status">' + I("pencil") + 'Working rota</span>';
}
const workspaceTabs = [
  ["rota", "Week planner", "grid", "Planner"],
  ["overview", "Shift overview", "overview", "Overview"],
  ["checks", "Staffing checks", "shield", "Checks"],
  ["leave", "Leave", "cal"],
  ["training", "Training", "book"],
  ["staff", "Staff", "home"],
  ["payroll", "Payroll", "clock"],
];
function render(keep = false) {
  if (tab !== "rota") window.MaryAccess.leavePlannerFullscreen();
  if (tab!=="payroll") rememberSignedReport();
  window.MaryAccess.replaceWeek(tab === "staff" ? directoryPath() : tab === "rota" ? "/manager" : "/" + tab, week);
  window.MaryAccess.pageTitle(tab==="settings" ? "Settings" : workspaceTabs.find(([id])=>id===tab)[1]);
  mast();
  if (tab === "settings") {
    recordTab("settings","settings",null,week*7,week*7+6);
    main.innerHTML = settingsView();
    return;
  }
  if (keep && $(".scroller"))
    gridScroll = [$(".scroller").scrollLeft, $(".scroller").scrollTop];
  weekActivities=learningActivities(data);
  weekTraining = floorTraining(data,weekActivities);
  const g = gaps(),
    sessions = trainingSessionRows("week").filter(row => !row.session.individual),
    sh = data.shifts.filter(s=>weekOfDay(s.day)===week).concat(agencyBookings().filter(b=>agencyOnDuty(b) && weekOfDay(b.day)===week).map(b=>({...b,person:agencyPerson(b)})));
  const period = lockedPeriod(data.ledger,week*7);
  main.innerHTML =
    '<div class="intro rota-intro"><div><div class="headingline"><h1>Weekly rota</h1></div>' +
    '<div class="sub rota-meta"><span>Mary House, Hastings</span>' + weekStatusBadge(period) + '</div></div>' +
    window.MaryAccess.weekNavigation(week, weekTitle()) +
    (tab === "rota" && (!period || sh.some(s=>s.status==="Confirmed")) ? '<div class="actions">' + button("Copy week", "copyWeek", "copy") +
      (period ? "" : button("Publish week", "publish", "publish", "btn emphasis") + button("Add shift", "add", "plus", "btn primary")) + '</div>' : "") +
    '<div class="metrics" role="group" aria-label="Week summary">' +
    metric("cal", sh.length, sh.length === 1 ? "scheduled shift" : "scheduled shifts", sh.length === 1 ? "Shift" : "Shifts",
      countLabel(new Set(sh.map(s => s.person)).size, "person", "people")) +
    metric(g.length ? "alert" : "shield", g.length, g.length === 1 ? "staffing gap" : "staffing gaps", g.length === 1 ? "Gap" : "Gaps",
      g.length ? short(g[0].day) + " · " + gapTime(g[0]) : "No current gaps", "checks") +
    metric("book", sessions.length, sessions.length === 1 ? "group training session" : "group training sessions", "Training",
      (sessions.length === 1 ? sessions[0].title + " · " : "") +
      countLabel(sessions.reduce((sum, row) => sum + (row.booked ? row.session.people.length : 0), 0), "booking", "bookings"), "training") +
    '</div></div>' +
    (period && tab!=="payroll" ? lockBanner(period) : "") +
    '<section class="board' + (tab === "rota" ? " rota-board" : "") + '"><div class="boardtop"><nav class="tabs" aria-label="Rota workspaces">' +
    workspaceTabs
      .map(
        ([id, name, ic, shortName]) =>
          '<button class="tab ' +
          (tab === id ? "active" : "") +
          '" data-action="' +
          id +
          '" aria-label="'+name+(id==="checks" && g.length ? ', '+countLabel(g.length,"gap","gaps") : '')+'" aria-pressed="' +
          (tab === id) +
          '">' +
          I(ic) +
          (shortName ? '<span class="tab-long">'+name+'</span><span class="tab-short" aria-hidden="true">'+shortName+'</span>' : name) +
          (id === "checks" && g.length
            ? '<span class="count">' + g.length + "</span>"
            : "") +
          "</button>",
      )
      .join("") +
    '</nav>' +
    (tab === "rota"
      ? '<div class="toolbar planner-toolbar"><div class="filters">' + staffSearchBox(query) +
        '<label class="ctrl">' +
        I("filter") +
        '<select aria-label="Role filter" id="role"><option value="">All roles</option>' +
        roleList(data)
          .map(
            (r) =>
              '<option value="' +
              esc(r.id) +
              '" ' +
              (r.id === role ? "selected" : "") +
              ">" +
              esc(r.name) +
              (r.archived ? " · Archived" : "") +
              "</option>",
          )
          .join("") +
        "</select></label></div>" + window.MaryAccess.plannerFullscreenButton + "</div>"
      : "") +
    '</div>' +
    (payrollReturn && tab!=="payroll" ? '<div class="source-return">'+button("Return to Payroll", "returnPayroll", "left")+'</div>' : "") +
    '<div id="content"></div></section>';
  content();
  {
    const selected = $(".tabs .active"), strip = selected.parentElement;
    if (strip.scrollWidth > strip.clientWidth)
      strip.scrollLeft = selected.offsetLeft - strip.offsetLeft - (strip.clientWidth - selected.offsetWidth) / 2;
  }
  const sc = $(".scroller");
  if (sc) {
    sc.scrollLeft = gridScroll[0];
    sc.scrollTop = gridScroll[1];
    rememberGrid();
  }
}
let weekTraining = [], weekActivities = [];
function alongsideCredits() {
  const credits=[];
  for (const booking of data.ledger.bookings || []) {
    for (const row of booking.rows) {
      if (!row.creditShift) continue;
      const shift=bookingRowShift(data,booking.person,row);
      if (shift) credits.push({shift,row,booking,
        label:"Annual leave alongside work · "+short(row.day)+" · "+hours(quarter(row.leave))+" h"});
    }
  }
  return credits;
}
function shiftChip(a, outcome, credits, dutyDay) {
  const [style, icon]=styleOf(a.kind);
  const category=outcome?.absence?.category ?? outcome?.category;
  const work=coverRanges(a,outcome);
  const away=leaveStyles[category] && !timingUnresolved(a,outcome) && !work.length;
  const exclusion=floorCoverExclusion(data,a,outcome);
  const {available,blocked,unavailable}=shiftTrainingCover(work,weekTraining,a.person);
  const plan=ranges(a), absent=absentRanges(a,outcome?.pairedLeave?.sick ?? outcome);
  const annual=outcome?.pairedLeave ? absentRanges(a,outcome.pairedLeave.annual) : [];
  const detail=outcomeLines(a,outcome);
  const unresolved=timingUnresolved(a,outcome);
  const adjusted=outcome && !unresolved && !away && !absent.length && detail;
  const role=assignedRole(data,a);
  const title=(away ? category : shiftLabel(a.kind,a.day))+(dutyDay!=null && dutyDay!==a.day ? " from "+short(a.day) : "");
  const headlinePeriods=adjusted && work.length ? work : plan;
  const headline=briefDutyTime(headlinePeriods,a.day);
  const flags=[exclusion,unresolved && "Times need review"].filter(Boolean);
  const summary=absent.length && !unresolved ? (away ? shiftLabel(a.kind,a.day) : category==="Sick leave" ? "Sick" : category)+" · "+elapsedLabel(intervalMinutes(absent))+" · "+cardDates(absent) :
    unavailable.length ? "Unavailable · "+cardDates(unavailable) :
    blocked.length && !exclusion ? "Training · "+cardDates(blocked) :
    credits.length ? "Leave credit · "+short(credits[0].row.day) :
    adjusted ? (work.length ? "Recorded hours" : "No work recorded") : "Shift details";
  const markers=[];
  if (annual.length) markers.push(["cal","Annual leave",intervalMinutes(annual)]);
  if (category==="Sick leave") markers.push(["heart","Sick leave",!unresolved && absent.length ? intervalMinutes(absent) : undefined]);
  else if (!away && leaveStyles[category]) markers.push([leaveStyles[category][1],category,!unresolved && absent.length ? intervalMinutes(absent) : undefined]);
  if (credits.length && category!=="Annual leave") markers.push(["cal","Annual leave alongside work",credits.reduce((sum,c)=>sum+quarter(c.row.leave),0)]);
  const trainingAbsence=[];
  if (unavailable.length) {
    for (const [unpaid, key, label] of [[false,"heart","Sick leave"],[true,"unpaid","Unpaid absence"]]) {
      const activities=weekTraining.filter(s=>s.status==="Unavailable" && Boolean(s.unpaid)===unpaid);
      const spans=shiftTrainingCover(unavailable,activities,a.person).unavailable;
      if (!spans.length) continue;
      const existing=markers.find(([k])=>k===key);
      if (existing && Number.isFinite(existing[2])) existing[2]+=intervalMinutes(spans);
      else if (!existing) markers.push([key,label,intervalMinutes(spans)]);
      trainingAbsence.push({label:label+" during training",spans});
    }
  }
  if (blocked.length) {
    const known=shiftTrainingCover(blocked,weekActivities,a.person).blocked;
    markers.push(["book","Training affects cover",known.length ? intervalMinutes(known) : undefined]);
  }
  if (flags.length) markers.push(["alert",flags.join(" · ")]);
  const recorded=outcome && !outcome.assumed && !outcome.pending && !unresolved;
  const timedRecord=recorded && outcome.intervals!=null;
  const groups=[{label:exclusion ? (timedRecord ? "Worked" : "On duty") :
    blocked.length || unavailable.length ? "Available for cover" : timedRecord ? "Worked" : "On duty",spans:available},
    {label:category,spans:absent},{label:"Annual leave",spans:annual},...trainingAbsence,...plannerTrainingGroups(blocked,weekActivities,a.person,true)];
  if (timedRecord && work.length) {
    const first=work[0][0], last=work.at(-1)[1];
    for (const [lo,hi] of addedWork(plan,[...work,...absent,...annual])) {
      const label=hi===first && plan.some(([start,end])=>start<first && first<end) ? "Late start" :
        lo===last && plan.some(([start,end])=>start<last && last<end) ? "Early finish" : "Outside recorded hours";
      groups.push({label,spans:[[lo,hi]]});
    }
  }
  const attention=[exclusion,unresolved && "Attendance times need checking before cover can be confirmed."].filter(Boolean);
  const hasTimeline=absent.length || blocked.length || unavailable.length || timedRecord;
  const attendance=unresolved ? "" : hasTimeline && groups.some(group=>group.spans.length) ?
    detailTimeline("Shift timeline",plannerTimeRows(a.day,groups)) :
    recorded && !work.length ? detailSection("Attendance",cardLine("No hours worked")) :
    outcome?.assumed ? detailSection("Attendance",cardLine("Assumed worked as rostered")) :
    recorded && outcome.category==="Care worked" ? detailSection("Recorded care hours",cardLine(hours(outcome.minutes)+" h")) : "";
  const booking=away && bookingFor(data,a.id);
  const extraPaid=payCreditFor(data.ledger,a)?.extraPaid ?? outcome?.extraPaid;
  const info=cardLine(short(a.day)+" · "+roleText(role))+
    detailSection("Rostered "+(away ? shiftLabel(a.kind,a.day).toLowerCase()+" shift" : "shift"),plan.map(span=>cardLine(cardTime([span],a.day))).join(""))+
    attendance+
    detailSection(unpaidLeaveTypes.includes(category) ? "Unpaid leave" : "Leave credit",credits.map(c=>cardLine(c.label)).join("")+(booking?.week!=null ? cardLine("Whole-week booking") : ""))+
    (extraPaid ? detailSection("Additional paid credit",cardLine(hours(extraPaid)+" h")) : "")+
    detailSection("Needs attention",attention.map(cardLine).join(""));
  const classes=away ? "leave-chip "+leaveStyles[category][0] : style;
  const card=plannerCard({style:"shift-card "+classes,title,time:headline,periodCount:headlinePeriods.length,icon:away ? leaveStyles[category][1] : icon,
    iconMinutes:away ? intervalMinutes(absent) : undefined,markers,caption:adjusted ? summary : "",dutyDay,action:["edit",a.id],actionLabel:["Shift details",getPerson(a.person).name,short(a.day),title,headline].join(", "),
    selected:draft?.id===a.id,summary,details:info});
  return window.MaryAccess.withPlannerNote(card,esc(data.ledger.shiftNotes?.[a.id]));
}
function sessChip(s) {
  return trainingCard({...s,date:short(s.day),time:sessionTime(s),sessionId:s.id,
    minutes:s.status==="Unavailable" ? s.end-s.start : s.credit,
    duration:s.status==="Unavailable" ? null : elapsedLabel(s.credit),
    recordedOnly:s.status==="Attended" && s.start!=null && s.credit!==s.end-s.start,
    review:s.status==="Attended" && data.ledger.attendance[s.id+"-"+s.people[0]]?.review});
}
function agencyBookings() {
  return data.ledger.agencyBookings ?? [];
}
function agencyChip(b) {
  const [style,icon]=styleOf(b.kind);
  const title=b.name || (b.status==="Requested" ? "Agency requested" : "Name pending");
  const times=briefDutyTime(b.intervals ?? ranges(b),b.day);
  return plannerCard({style,icon,title,time:shiftLabel(b.kind,b.day)+" · "+times,
    caption:b.status==="Confirmed" || (!b.name && b.status==="Requested") ? "" : b.status,
    action:["agencyedit",b.id],actionLabel:"Agency booking · "+title+" · "+b.status+" · "+times,
    details:cardLine(b.agency)+cardLine(roleText(b.role)+" · "+short(b.day))+cardLine(b.status)+
      detailSection("Booked hours",cardLine(cardTime(ranges(b),b.day)))+
      (b.intervals ? detailSection("Attended",cardLine(cardTime(b.intervals,b.day))) : "")});
}
function agencyHours(periodBookings) {
  if (!periodBookings.length) return "";
  const recorded=periodBookings.filter(b=>b.status==="Attended");
  const total=recorded.reduce((sum,b)=>sum+intervalMinutes(b.intervals),0);
  return '<details class="pay-disclosure agency-hours"><summary>'+I("building")+'Agency hours · '+hours(total)+' h attended</summary>'+
    '<p>Recorded attendance for agency invoice checks. Employee payroll totals exclude these hours.</p>'+
    periodBookings.map(b=>'<p>'+esc([short(b.day),b.agency,b.name || "Name pending",roleText(b.role),shiftLabel(b.kind,b.day),b.status].join(" · "))+
      (b.intervals ? ' · '+hours(intervalMinutes(b.intervals))+' h' : '')+'</p>').join("")+'</details>';
}
function agencySummary(b) {
  const row=(label,value)=>'<div><dt>'+label+'</dt><dd>'+esc(value)+'</dd></div>';
  return '<section class="agency-summary"><header>'+I("people")+'<div><h3>'+esc(b.agency)+'</h3><p>'+esc(b.name || "Worker name pending")+
    '</p></div></header><dl>'+row("Status",b.status)+row("Role",roleText(b.role))+row("Shift",shiftLabel(b.kind,b.day)+" · "+cardTime(ranges(b),b.day))+
    (b.intervals ? row("Attended",cardTime(b.intervals,b.day)) : "")+'</dl></section>';
}
function sortedDirectoryNames(entries) {
  return [...entries].sort((a,b)=>a.name.localeCompare(b.name,"en-GB",{sensitivity:"base",numeric:true}));
}
function agencyWorkerLabels(team) {
  const counts=new Map();
  for (const worker of team) {
    const key=agencyNameKey(worker.name);
    counts.set(key,(counts.get(key) ?? 0)+1);
  }
  return new Map(team.map(w=>[w.id,counts.get(agencyNameKey(w.name))>1 ? w.name+" · "+w.id.slice(-6) : w.name]));
}
function agencyForm(seed={}) {
  const b=seed, existing=!!b.id;
  const day=b.day ?? week*7;
  const choices=bookingChoices(day,existing ? b : null);
  if (!choices.length) return noShiftTypes();
  const kind=choices.some(([id])=>id===b.kind) ? b.kind : choices[0][0];
  const lock=existing && agencyBookingLock(data.ledger,b);
  if (lock) {
    panel("Agency booking",short(day),lockBanner(lock)+agencySummary(b),button("Close","close","x"));
    return;
  }
  const rolesAvailable=roleList(data).filter(r=>!r.archived || r.id===b.role);
  const directory=readAgencyDirectory(data.ledger);
  const agencies=sortedDirectoryNames(directory.agencies.filter(a=>!a.archived));
  if (!existing && !agencies.length) {
    panel("Book agency cover",short(day),
      '<p>No active agencies are available. Add or restore an agency in <strong>Staff → Agencies</strong> to book cover.</p>',
      button("Close","close","x")+agencyDirectoryLink());
    return;
  }
  const bookedId=existing ? bookingAgencyId(b) : "";
  const keepSnapshot=existing && !agencies.some(a=>a.id===bookedId && a.name===b.agency);
  const bookedValue=keepSnapshot ? "@booked" : bookedId;
  const providerOptions=[["","Choose an agency"]];
  if (keepSnapshot) providerOptions.push(["@booked",b.agency+" · As booked"]);
  providerOptions.push(...agencies.map(a=>[a.id,a.name]));
  const status=b.status ?? "Requested";
  const statusInfo={Requested:"Cover stays open until the agency confirms.",Confirmed:"Saving counts this worker towards cover for the booked hours.",
    Attended:"Record the hours worked for staffing cover and Agency hours.", "No-show":"A no-show contributes no cover or attended hours.",
    Cancelled:"A cancelled booking contributes no cover or attended hours."};
  decisionForm(existing ? "Agency booking" : "Book agency cover",short(day),
    '<div class="agency-form"><section class="agency-section"><h3>'+I("people")+'Agency and worker</h3><div class="agency-team">'+
    select("Agency","agencyProvider",providerOptions,bookedValue)+
    '<label class="field"><span>Worker</span><select id="agencyReturning" data-staff-picker="agency" aria-haspopup="dialog"></select></label></div>'+
    '<p class="sub" id="agencyWorkerHint" hidden>No active workers for this agency. Leave the name pending or add a worker in Staff → Agencies.</p>'+
    '</section><section class="agency-section"><h3>'+I("cal")+'Shift details</h3>'+
    select("Booked role","agencyRole",[["","Choose a role"],...rolesAvailable.map(r=>[r.id,r.name])],b.role || role)+
    '<div class="pair">'+dateField("Shift date","agencyDay",day)+select("Shift type","agencyKind",choices,kind)+'</div>'+
    '<div id="agencyPlan"></div></section><div class="agency-status">'+
    select("Booking status","agencyStatus",agencyStatuses.map(s=>[s,s]),status)+
    '<div class="agency-status-hint">'+I("shield")+'<p id="agencyStatusInfo" aria-live="polite"></p></div><div id="agencyActual"></div>'+
    '<label class="attendee"><input type="checkbox" id="agencyFemale" '+(b.female ? "checked" : "")+'><span id="agencyFemaleLabel"></span></label></div></div>'+
    (existing ? command("Delete booking","deleteagency",b.id,"trash") : "")+
    '<dialog id="agencyDiscard" aria-labelledby="agencyDiscardTitle"><header class="window-head">'+
    '<h3 id="agencyDiscardTitle">Discard unsaved booking changes?</h3></header><div class="actions">'+
    '<button type="button" class="btn" value="keep">'+I("left")+'Keep editing</button>'+
    '<button type="button" class="btn danger" value="discard">'+I("x")+'Discard changes</button></div></dialog>',
    ()=>{
      const parts=readParts(), day=readDay("agencyDay"), status=$("#agencyStatus").value;
      const choice=$("#agencyReturning").value;
      const returning=choice==="@booked" ? {id:b.workerId,name:b.name} : directory.workers.find(w=>w.id===choice);
      const selection=$("#agencyProvider").value;
      const provider=selection==="@booked" ? {id:bookedId,name:b.agency} : agencies.find(a=>a.id===selection);
      if (!provider) throw Error("Choose an agency.");
      const input={type:"agencyBooking",id:b.id,day,parts,kind:$("#agencyKind").value,status,
        workerId:returning?.id,name:returning?.name ?? "",role:$("#agencyRole").value,agency:provider.name,agencyId:provider.id,female:$("#agencyFemale").checked};
      if (status==="Attended") input.intervals=ranges({day,parts}).flatMap(([lo,hi],i)=>{
        const from=$("#agencyFrom"+i).value, to=$("#agencyTo"+i).value;
        if (!from && !to) return [];
        let start=dayOfMinute(lo)*1440+minutes(from);
        if (start<lo) start+=1440;
        let end=dayOfMinute(start)*1440+minutes(to);
        if (end<=start) end+=1440;
        return [[start,end]];
      });
      return input;
    },decisionActions("Save booking","check"));
  const readParts=()=>Array.from($("#agencyPlan").querySelectorAll(".pair"),(_,i)=>
    [minutes($("#agencyStart"+i).value),minutes($("#agencyEnd"+i).value)]);
  const pair=(i,a,z,actual)=>'<div class="pair">'+
    field(actual ? (i ? "Second arrival" : "Arrived at") : (i ? "Second start" : "Start"),(actual ? "agencyFrom" : "agencyStart")+i,a,"time")+
    field(actual ? (i ? "Second departure" : "Left at") : (i ? "Second finish" : "Finish"),(actual ? "agencyTo" : "agencyEnd")+i,z,"time")+'</div>';
  const showActual=(saved)=>{
    const status=$("#agencyStatus").value;
    $("#agencyStatusInfo").textContent=statusInfo[status];
    $("#agencyFemaleLabel").textContent=status==="Requested" ? "Request a worker who meets the female shift staffing target" : "Agency confirmed eligibility for the female shift staffing target";
    $("#agencyActual").innerHTML=status!=="Attended" ? "" : ranges({day:readDay("agencyDay"),parts:readParts()}).map(([lo,hi],i)=>{
      const span=saved ? saved.find(([s,e])=>lo<=s && e<=hi) : [lo,hi];
      return pair(i,span ? clock(span[0]) : "",span ? clock(span[1]) : "",true);
    }).join("")+($("#agencyKind").value==="Split" ? '<p class="sub">Leave both times blank for a missed interval.</p>' : "");
  };
  const showPlan=(saved)=>{
    const kind=$("#agencyKind").value;
    const first=shiftTemplates(data,readDay("agencyDay"))[kind].slice(0,2);
    const parts=saved ?? (kind==="Split" ? [first,[900,1080]] : [first]);
    $("#agencyPlan").innerHTML=parts.map(([s,e],i)=>pair(i,clock(s),clock(e),false)).join("");
  };
  const discard=$("#agencyDiscard");
  discard.onclick=event=>{
    const choice=event.target.closest("button");
    if (!choice) return;
    discard.close();
    if (choice.value==="discard") closePanel(true);
  };
  $("#agencyProvider").required=true;
  $("#agencyRole").required=true;
  $("#agencyStatus").setAttribute("aria-describedby","agencyStatusInfo");
  refreshBookingTypes($("#agencyKind"),day,existing ? b : null);
  showPlan(kind==="Split" && b.parts?.length!==2 ? undefined : b.parts); showActual(b.intervals);
  $("#agencyDay").addEventListener("input",()=>{
    const day=readDay("agencyDay");
    refreshBookingTypes($("#agencyKind"),day,existing ? b : null);
    drawer.querySelector(".eyebrow").textContent=validDay(day) ? short(day) : "";
  });
  const resetEligibility=()=>{if ($("#agencyStatus").value!=="Requested") $("#agencyFemale").checked=false;};
  const showWorkers=(initial=false)=>{
    const selection=$("#agencyProvider").value;
    const agency=agencies.find(a=>a.id===(selection==="@booked" ? bookedId : selection));
    const team=agency ? directory.workers.filter(w=>w.agencyId===agency.id && !w.archived).sort(comparePlannerStaff) : [];
    const labels=agencyWorkerLabels(team);
    const picker=$("#agencyReturning");
    picker.replaceChildren(new Option("Name pending",""));
    let savedWorker="";
    if (existing && b.name && selection===bookedValue) {
      savedWorker=b.workerId;
      if (!team.some(w=>w.id===b.workerId && w.name===b.name)) {
        savedWorker="@booked";
        picker.add(new Option(b.name+" · As booked",savedWorker));
      }
    }
    if (team.length) {
      const group=document.createElement("optgroup");
      group.label=agency.name;
      for (const w of team) group.append(new Option(labels.get(w.id),w.id));
      picker.append(group);
    }
    picker.value=initial ? savedWorker : "";
    picker.disabled=picker.options.length===1;
    $("#agencyWorkerHint").hidden=!agency || !!team.length || !!savedWorker;
  };
  showWorkers(true);
  $("#agencyProvider").onchange=()=>{showWorkers();resetEligibility();};
  $("#agencyReturning").onchange=resetEligibility;
  $("#agencyRole").onchange=resetEligibility;
  $("#agencyKind").onchange=()=>{showPlan();showActual();};
  let previousStatus=status;
  $("#agencyStatus").onchange=()=>{
    if (previousStatus==="Requested") resetEligibility();
    previousStatus=$("#agencyStatus").value;
    showActual(b.intervals);
  };
}
function confirmAgencyDeletion(booking) {
  const rev=data.ledger.rev;
  const consequence=booking.status==="Attended"
    ? "Deleting this booking removes its cover and "+hours(intervalMinutes(booking.intervals))+" h from Agency hours."
    : agencyOnDuty(booking) ? "Deleting this booking removes its cover from the working rota." : "Deleting this booking removes it from the working rota.";
  decisionForm("Delete agency booking?",short(booking.day),
    agencySummary(booking)+'<p class="agency-delete-note">'+I("alert")+'<span>'+esc(consequence)+'</span></p>',
    ()=>({type:"deleteAgencyBooking",id:booking.id,rev}),
    command("Keep booking","agencyedit",booking.id,"left")+button("Delete booking","commitDecision","trash","btn danger"));
}
function content() {
  const box = $("#content");
  if (tab==="payroll") {
    const handover=displayedHandover();
    box.innerHTML=payrollView(handover);
    rememberSignedReport(handover);
    const {start,end,record}=handover;
    recordTab(JSON.stringify([tab,start,end,selectedPerson,handoverChoice,record]),tab,selectedPerson,start*7,end*7-1,record);
    return;
  }
  const scope=tab==="leave"?leaveScope:tab==="training"?trainingScope:null;
  const period=scope==="period"?chosenPeriod():[week,week+1];
  const subject=tab==="leave"?leaveStaff:tab==="training"?trainingPerson:null;
  recordTab(JSON.stringify([tab,period,subject,scope]),tab,subject,scope==="all"?null:period[0]*7,scope==="all"?null:period[1]*7-1,scope);
  if (tab === "staff") {
    box.innerHTML = staffList();
    return;
  }
  if (tab === "overview") {
    box.innerHTML = overviewView();
    return;
  }
  if (tab === "checks") {
    box.innerHTML = checks();
    return;
  }
  if (tab === "leave") {
    box.innerHTML = leaveWindow();
    return;
  }
  if (tab === "training") {
    box.innerHTML = training();
    return;
  }
  const days = Array.from({ length: 7 }, (_, i) => week * 7 + i),
    sh = data.shifts.filter(s=>weekOfDay(s.day)===week);
  const weekAttendance = new Map(data.ledger.actuals.map(r=>[r.id,r]));
  const activities=weekActivities.filter(s=>weekOfDay(s.day)===week);
  const sess=plannerSessionCards(data,groupTrainingAttendance(activities,true),weekAttendance);
  const today=londonDay();
  const bookedKinds = new Set([...sh,...agencyBookings().filter(b=>days.includes(b.day))].map(s=>s.kind));
  let out =
    '<div class="scroller" role="region" tabindex="0" aria-label="Weekly rota, scroll to see more staff and days"><table aria-label="Weekly staff rota"><colgroup><col class="staffcol">' +
    days.map(() => "<col>").join("") +
    '</colgroup><thead><tr><th class="first" scope="col">Staff member</th>' +
    days
      .map(
        (d, i) =>
          '<th scope="col"'+(d===today ? ' aria-current="date"' : '')+' class="' +
          (i > 4 ? "weekend" : "") +
          '"><button data-day="' +
          d +
          '" aria-label="View ' +
          long(d) +
          '">' + I("cal") + '<span class="dow">' +
          dateLabel(d, { weekday: "short" }) +
          '</span><span class="daynum">' +
          dateAt(d).getUTCDate() +
          "</span></button></th>",
      )
      .join("") +
    "</tr></thead><tbody>";
  let matched = 0;
  const weeklyHours = plannerWeekHours(data,week);
  const matchesQuery = staffSearchMatcher(query);
  const directory=weeklyDirectory(data,week,sess).sort(comparePlannerStaff);
  const alongside=alongsideCredits();
  const linkedRows=new Set(alongside.map(c=>c.row));
  const shiftsById=new Map(data.shifts.map(s=>[s.id,s]));
  const shiftsByPerson = new Map();
  const shiftRoles = new Map();
  for (const shift of sh) {
    if (!shiftsByPerson.has(shift.person)) shiftsByPerson.set(shift.person, []);
    shiftsByPerson.get(shift.person).push(shift);
    shiftRoles.set(shift.id, assignedRole(data,shift));
  }
  const leaveByCell = new Map();
  for (const booking of data.ledger.bookings || []) {
    for (const row of booking.rows) {
      if (row.shift || linkedRows.has(row) || row.day < days[0] || row.day > days[6]) continue;
      if (row.weekMarker && booking.rows.some(x=>shiftsById.get(x.shift)?.day===row.day)) continue;
      const cell = booking.person+":"+row.day;
      if (!leaveByCell.has(cell)) leaveByCell.set(cell, []);
      leaveByCell.get(cell).push({booking,row});
    }
  }
  orderedPlannerRoles(roleList(data), data.ledger.plannerRoleOrder).forEach(({ id: r, name, icon }) => {
    if (role && role!==r) return;
    const ppl=directory.filter(p=>matchesQuery(staffSearchText(p)) &&
      (p.role===r || p.dayRoles?.includes(r) || shiftsByPerson.get(p.id)?.some(s=>shiftRoles.get(s.id)===r)));
    const agency=agencyBookings().filter(b=>weekOfDay(b.day)===week && b.role===r &&
      matchesQuery([b.agency,b.name,"Agency"].join(" ")));
    if (!ppl.length && !agency.length) return;
    matched += ppl.length+agency.length;
    out +=
      '<tr class="role-row" data-role-key="' + esc(r) + '"><td class="first"><div class="role-heading">' +
      (collapsed.has(r) ? '<button class="role-grip" aria-keyshortcuts="ArrowUp ArrowDown" aria-label="Reorder ' + esc(name) +
        '" title="Drag to reorder, or use the up and down arrow keys">' + I("grip") + '</button>' : '') +
      '<button class="gline" data-group="' + esc(r) +
      '" aria-expanded="' +
      !collapsed.has(r) +
      '">' +
      I(collapsed.has(r) ? "right" : "down") + I(icon) +
      esc(name) +
      ' <span class="rolecount">' +
      (ppl.length+new Set(agency.filter(agencyOnDuty).map(agencyPerson)).size) +
      '</span></button></div></td><td colspan="7"></td></tr>';
    if (collapsed.has(r)) return;
    for (const p of ppl) {
      const tally = weeklyHours.get(p.id);
      out +=
        '<tr class="personrow"><th scope="row" class="first"><span class="person"><span class="initials t' +
        (Number(p.id.slice(2)) % 5) +
        '">' +
        esc(initials(p.name)) +
        "</span>" +
        esc(p.name) +
        '</span><small class="weekly-hours">' +
        hours(tally.total) + " h total · " + hours(contractAt(data,p.id,week)) + " h contract" +
        "</small>" + (tally.training || sess.some(s=>s.status!=="Unavailable" && s.people.includes(p.id)) ? '<small class="weekly-hours training-hours">Includes '+hours(tally.training)+
          ' h training'+(tally.timingReview ? ' · overlap to review' : '')+'</small>' : '')+"</th>";
      const personShifts=(shiftsByPerson.get(p.id) || []).filter(s=>shiftRoles.get(s.id)===r);
      for (const [i, d] of days.entries()) {
        const profileRole=(p.dayRoles?.[i] ?? p.role)===r;
        const entries = personShifts
          .filter(a=>a.day===d)
          .map(a=>shiftChip(a,weekAttendance.get(a.id),alongside.filter(c=>c.shift.id===a.id)))
          .concat(
            sess
              .filter((s) => profileRole && s.day === d && s.people.includes(p.id))
              .map(sessChip),
          );
        if (profileRole) {
          for (const {booking:b,row} of leaveByCell.get(p.id+":"+d) || []) {
            const [style,icon] = styleOf(b.category);
            const time=b.sickMinutes!=null ? "Period total · "+sicknessPeriodLabel(b) : row.weekMarker ? "Whole week" : hours(quarter(row.leave))+" h";
            entries.unshift(plannerCard({style:"leave-chip "+style,icon,title:b.category,
              iconMinutes:row.weekMarker || b.sickMinutes!=null ? undefined : quarter(row.leave),time:row.weekMarker ? time : short(d),
              action:["booking",b.id],details:cardLine(p.name)+detailSection(row.weekMarker ? "Booking" : "Booked leave",cardLine(short(d))+cardLine(time))}));
          }
        }
        out +=
          '<td class="' +
          (i > 4 ? "weekend" : "") +
          '">' +
          (entries.join("") || (!profileRole || isArchived(data,p.id) || payrollLocked(data.ledger,d) ? "–" :
            '<button class="empty" data-new="' +
              p.id +
              "," +
              d +
              '" aria-label="Add shift for ' +
              esc(p.name) +
              ", " +
              short(d) +
              '">' + I("plus") + '</button>')) +
          "</td>";
      }
      out += "</tr>";
    }
    if (agency.length) out+='<tr><th class="first" scope="row">Agency cover</th>'+days.map(d=>
      '<td>'+agency.filter(b=>b.day===d).map(agencyChip).join("")+'</td>').join("")+'</tr>';
  });
  box.innerHTML =
    out +
    "</tbody></table>" +
    (!data.people.length && !matched
      ? '<div class="no-match">Your rota is empty. ' + button("Add staff member", "addStaff", "plus") + "</div>"
      : !matched ? '<div class="no-match">No matching staff'+(role || query ? ' <button class="btn" data-clear-search="search">'+I("refresh")+'Clear filters</button>' : "")+'</div>' : "") +
    '</div>'+plannerLegend(
      [...namedShiftKinds(data.ledger,week*7).filter(id=>bookedKinds.has(id) || (!id.startsWith("shift-") && !shiftRetiredOn(data.ledger,id,week*7))), ...Object.keys(leaveStyles)]
        .flatMap(kind => weekShiftNames(data.ledger,kind,week).map(name=>cardKey(styleOf(kind)[1],name)))
        .join("") +
      [["book","Training"],["heart","Sick leave"],["unpaid","Unpaid absence"]].map(([key,label])=>cardKey(key,label)).join("")
    );
}
function gapName(g) { return g.check === "female" ? "Female staff" : roleText(g.role); }
function gapTime(g, showEndDate=false, issue) {
  if (g.band==="Daily") return "Daily cover";
  const band=g.band ? (g.bandLabel ?? shiftName(issue ?? data.ledger,g.band,gapShiftDay(g)))+" · " : "";
  const time=band+clock(g.start)+"–"+clock(g.end);
  if (showEndDate && g.end>=1440) {
    const endDate=short(g.day+dayOfMinute(g.end));
    return time+" "+endDate.replaceAll(" ","\u00a0");
  }
  return g.end>1440 ? time+" next day" : time;
}
function gapSegments(g, details) {
  return details.filter(s => s.role === g.role && s.band === g.band && gapShiftDay(s)===gapShiftDay(g) &&
    s.day*1440+s.start >= g.day*1440+g.start && s.day*1440+s.end <= g.day*1440+g.end);
}
function coverPersonName(id, span) {
  const role=span.personRoles?.[id] ?? span.role;
  let name=getPerson(id)?.name;
  if (!name) {
    const interval=[span.day*1440+span.start,span.day*1440+span.end];
    const booking=agencyBookings().find(b=>{
      if (agencyPerson(b)!==id || b.role!==role) return false;
      const cover=agencyCover(b);
      if (span.band!=="Daily") return cover.some(pair=>overlaps(pair,interval));
      // Daily cover credits the start of the booked duty, including attendance after midnight.
      return ranges(b).some(duty=>dayOfMinute(duty[0])===span.day && cover.some(pair=>overlaps(pair,duty)));
    });
    if (booking) name="Agency · "+(booking.name || "Name pending")+" ("+booking.agency+")";
  }
  return span.check==="female" && name ? name+" ("+roleText(role)+")" : name;
}
function countedCover(g, details) {
  const spans=gapSegments(g,details);
  if (!spans.length) return "";
  const names=(ids,span)=>ids.map(id=>coverPersonName(id,span)).filter(Boolean).map(esc).join(", ");
  const eligible=g.check==="female" ? '<p><strong>Counting roles:</strong> '+g.roles.map(id=>esc(roleText(id))).join(", ")+'</p>' : "";
  return eligible+
    spans.map(s => '<p>' + (spans.length > 1 ? '<strong>'+ (s.day!==g.day ? short(s.day)+" · " : "")+clock(s.start)+"–"+clock(s.end)+'</strong><br>' : "") +
      (s.counted.length ? "Counted: " + names(s.counted,s) : "Nobody counted") +
      (s.training.length ? "<br>In training: " + names(s.training,s) : "") +
      (s.unavailable.length ? "<br>Absent from training: " + names(s.unavailable,s) : "") + '</p>').join("");
}
function gapPayrollLock(gap) {
  return lockedPeriod(data.ledger,gap.day,gap.day+Math.floor((gap.end-1)/1440));
}
function gapCard(source, coverage, day) {
  const g = day===undefined ? source : gapOnDay(source,day);
  if (!g) return "";
  const gapAction='data-gap="' + esc(JSON.stringify(source)) + '" data-gapweek="' + coverage.week + '"' +
    (day===undefined ? "" : ' data-gapday="' + day + '"');
  const scope=day===undefined ? "week" : "day";
  const id=["gap",scope,g.day,gapShiftDay(g),g.band,g.start,g.check || "role",encodeURIComponent(g.role ?? "")].join("-");
  const lock = gapPayrollLock(g);
  const requests = agencyRequestsForGap(data,g);
  const label = requests.length > 1 ? "Review agency requests" : "Review agency request";
  const action = lock ? '<span class="gap-lock">'+I("lock")+'Payroll locked</span>' :
    '<button class="btn" aria-describedby="'+id+'-label" '+gapAction+'>'+(requests.length ? I("people")+label : I("plus")+"Add cover")+'</button>';
  const origin = gapShiftDay(g)<g.day ? '<span class="gap-origin">From '+short(gapShiftDay(g))+" "+esc(shiftLabel(g.band,gapShiftDay(g)).toLowerCase())+"</span>" : "";
  const breakdown=countedCover(g,coverage.details);
  const toggle=breakdown ? '<button type="button" class="gap-toggle" aria-expanded="false" aria-controls="'+id+
    '" aria-describedby="'+id+'-label">'+I("right")+'Cover details</button>' : "";
  return '<article class="issue-card"><div class="gap-top"><div class="gap-identity" id="'+id+'-label"><strong>'+
    esc(gapName(g))+'<span class="visually-hidden"> needed</span></strong>'+
    '<span class="gap-when">'+I(g.band==="Daily" ? "cal" : styleOf(g.band)[1])+
    '<span><span class="visually-hidden">'+short(g.day)+' · </span>'+esc(gapTime(g,true))+'</span></span>'+origin+'</div>'+
    '<div class="gap-figures"><strong class="gap-short">'+(g.need-g.have)+' short</strong>'+
    '<span>'+g.have+' of '+g.need+' in cover</span></div></div>'+
    '<div class="gap-controls">'+toggle+'<div class="gap-action">'+action+'</div></div>'+
    (breakdown ? '<div class="cover-breakdown" id="'+id+'" hidden>'+breakdown+'</div>' : '')+'</article>';
}
function gapDisplayOrder(a,b) {
  return a.day-b.day || Number(a.band==="Daily")-Number(b.band==="Daily") || a.start-b.start ||
    shiftLabel(a.band,gapShiftDay(a)).localeCompare(shiftLabel(b.band,gapShiftDay(b)),"en-GB") || gapName(a).localeCompare(gapName(b),"en-GB");
}
function dailyTargetsMet(details, showDate) {
  const met=details.filter(s=>s.band==="Daily" && s.have>=s.need);
  if (!met.length) return "";
  return '<section class="checks-met"><h3>'+I("shield")+'Daily targets met</h3><ul>'+met.map(s=>
    '<li class="impact">'+(showDate ? short(s.day)+" · " : "")+'<span class="visually-hidden">Daily cover · </span>'+
    esc(roleText(s.role))+' · <strong>'+s.have+' of '+s.need+'</strong></li>').join("")+'</ul></section>';
}
function tabTitleBar(title, action = "", headingId = "") {
  const id = headingId ? ' id="'+esc(headingId)+'"' : "";
  return '<header class="tab-titlebar"><h2'+id+'>'+esc(title)+'</h2><span class="title-flower" aria-hidden="true"></span>'+action+'</header>';
}
function agreementWarning(c) {
  const shift = c.firm && data.shifts.find(s => s.id === c.shift);
  const locked = shift && shiftLockedPeriod(data, shift);
  const action = shift ? command(locked ? "View shift" : "Edit shift", "edit", shift.id, locked ? "grid" : "pencil") : "";
  return '<div class="impact warn"><p>' + esc(c.text) + '</p>' + action + '</div>';
}
let overviewWeek, overviewDay = "";
const careRoles = ["Registered nurse", "Senior support", "Support worker"];
function sortedOverviewRoles(ids) {
  return Array.from(ids, id => ({id, name: id === null ? "Female staff" : roleText(id)}))
    .sort((a, b) => Number(a.id === null) - Number(b.id === null) ||
      a.name.localeCompare(b.name, "en-GB", {sensitivity:"base"}));
}
function availableRange(intervals) {
  const values = intervals.map(interval => interval.have);
  const low = Math.min(...values), high = Math.max(...values);
  return low === high ? String(low) : low + "–" + high;
}
function overviewRolesFor(band, shifts) {
  const saved = savedOverviewRoles(data.ledger)[band];
  if (saved) return saved;
  const active = roleList(data).filter(role => !role.archived);
  const selected = new Set(band === "Daily" ? [] : careRoles.filter(id => active.some(role => role.id === id)));
  for (const shift of shifts) {
    for (const [role, spans] of shift)
      if (role !== null && spans.some(s => s.need || (band !== "Daily" && careRoles.includes(role) && s.have))) selected.add(role);
  }
  return [...selected];
}
function overviewRoleSettings() {
  const overview = shiftStaffingOverview(data, week);
  const options = roleList(data).map(r => [r.id, r.name+(r.archived ? " · Archived" : "")]);
  const day = settingsDate();
  const bands = targetBands(data.ledger,day);
  const sections = bands.map(band => [band, band === "Daily" ? "Daily cover" : shiftLabel(band,day)]);
  const fields = sections.map(([band, label]) =>
    '<fieldset data-overview-section="'+band+'"'+(band === bands[0] ? "" : " hidden")+'><legend>Roles to show · '+esc(label)+'</legend>'+ticks("overviewRole"+band, options, overviewRolesFor(band, overview[band] ?? []))+'</fieldset>');
  decisionForm("Shift overview roles", "Rota planning",
    select("Overview section", "overviewBand", sections, bands[0])+fields.join("")+
    '<p class="sub">Hidden roles still count towards the section’s staffing status.</p>',
    () => {
      const rolesByBand = {};
      for (const band of bands) {
        const inputs = drawer.querySelectorAll('[name="overviewRole'+band+'"]');
        if ([...inputs].some(input => input.checked !== input.defaultChecked))
          rolesByBand[band] = tickValues("overviewRole"+band);
      }
      if (!Object.keys(rolesByBand).length) {
        const band = $("#overviewBand").value;
        rolesByBand[band] = tickValues("overviewRole"+band);
      }
      return {type:"overviewRoles", rolesByBand};
    });
  $("#overviewBand").onchange = event => {
    for (const field of drawer.querySelectorAll("[data-overview-section]"))
      field.hidden = field.dataset.overviewSection !== event.target.value;
  };
}
function coverStatusCell(band, index, status) {
  const style = status === "Short" ? "short" : status === "Met" ? "met" : "";
  const symbol = I(style === "short" ? "alert" : style === "met" ? "check" : "minus");
  const title = band === "Daily" ? "Daily cover" : shiftLabel(band,week*7+index);
  return '<td><button type="button" class="cover-status '+style+'" data-cover-band="'+band+
    '" data-cover-index="'+index+'" aria-label="'+esc(title+', '+long(week*7+index)+', '+status+', view breakdown')+'">'+
    symbol+esc(status)+'</button></td>';
}
function overviewView() {
  overviewWeek = shiftStaffingOverview(data, week);
  const days = Array.from({length:7}, (_, i) => week*7+i);
  const visibleDays = days.map((day,index)=>({day,index})).filter(({index})=>overviewDay==="" || index===Number(overviewDay));
  const sections = targetBands(data.ledger,week*7).map(band => {
    const shifts = overviewWeek[band];
    if (!shifts) return "";
    const daily = band === "Daily";
    if (!shiftBands.includes(band) && !shifts.some(roles => [...roles.values()].some(spans => spans.some(s => s.need)))) return "";
    const visible = new Set(overviewRolesFor(band, shifts));
    if (shifts.some(shift => shift.get(null)?.some(s => s.need))) visible.add(null);
    const status = visibleDays.map(({index:i}) => {
      const shift = shifts[i];
      if (shiftRetiredOn(data.ledger,band,days[i])) return '<td aria-label="Retired">—</td>';
      const limit = limitingCoverInterval([...shift.values()].flat());
      const label = !limit ? "No target" : limit.have < limit.need ? "Short" : "Met";
      return coverStatusCell(band, i, label);
    }).join("");
    const rows = sortedOverviewRoles(visible).map(({id:role, name}) => '<tr><th scope="row">'+esc(name)+'</th>'+
      visibleDays.map(({index}) => {
        const spans = shifts[index].get(role);
        if (!spans?.length || (role === null && !spans.some(s => s.need))) return '<td>—</td>';
        const limit = limitingCoverInterval(spans);
        if (!limit) return '<td title="Available staff · No target"><strong>'+availableRange(spans)+'</strong></td>';
        const shortfall = limit.have < limit.need;
        const status = shortfall ? "Below target" : "Target met";
        return '<td class="'+(shortfall ? 'cover-short' : 'cover-met')+'" title="'+status+'" aria-label="'+status+', '+limit.have+' available, '+limit.need+' required">'+
          (shortfall ? '<span aria-hidden="true">↓ </span>' : I("check"))+
          '<strong>'+limit.have+'</strong> <span class="cover-target">/ '+limit.need+'</span></td>';
      }).join("")+'</tr>').join("");
    return '<tbody><tr class="cover-band"><th scope="rowgroup">'+(daily ? "Daily cover" : esc(weekShiftNames(data.ledger,band,week).join(" / ")))+'</th>'+status+'</tr>'+rows+'</tbody>';
  }).join("");
  const carryIn=gaps().find(g=>gapShiftDay(g)<days[0]);
  const carryLink=carryIn ? '<p><button class="btn" data-day="'+days[0]+'">'+I("cal")+'View '+short(days[0])+' gaps carried over from '+short(gapShiftDay(carryIn))+'</button></p>' : "";
  return '<section class="shift-overview">'+tabTitleBar("Shift overview")+'<div class="overview-content"><div class="overview-tools"><p>Available staff and target at the point of lowest cover. Select a shift status for details.</p>'+
    select("Days shown","overviewDay",[["","Whole week"],...days.map((day,index)=>[String(index),long(day)])],overviewDay)+'</div>'+carryLink+
    '<div class="cover-scroll'+(overviewDay==="" ? "" : " single-day")+'" role="region" aria-label="Weekly staffing by shift" tabindex="0"><table aria-label="Shift staffing overview">'+
    '<thead><tr><th scope="col">Shift and role</th>'+visibleDays.map(({day:d})=>'<th scope="col">'+short(d)+'</th>').join("")+
    '</tr></thead>'+sections+'</table></div></div></section>';
}
function showCoverBreakdown(band, index) {
  const shift = overviewWeek[band][index];
  const visible = new Set(overviewRolesFor(band, overviewWeek[band]));
  const sections = [];
  for (const {id:role, name} of sortedOverviewRoles(shift.keys())) {
    const spans = shift.get(role);
    const hidden = role !== null && !visible.has(role);
    const limit = limitingCoverInterval(spans);
    if (!limit && (hidden || role === null)) continue;
    sections.push('<section class="cover-detail"><h3>'+esc(name)+'</h3>'+
      (hidden ? '<p class="sub">'+(limit.have < limit.need ? 'Shortfall in a role outside your selection' : 'Target met in a role outside your selection')+'</p>' : '')+
      spans.map(s => '<p><span>'+(band === "Daily" ? "Available / daily target" : short(dayOfMinute(s.start))+' · '+clock(s.start)+'–'+
        (dayOfMinute(s.end) !== dayOfMinute(s.start) ? short(dayOfMinute(s.end))+' ' : '')+clock(s.end))+
        (s.need && s.roles?.length ? '<br><small>Counting roles: '+sortedOverviewRoles(s.roles).map(r=>esc(r.name)).join(", ")+'</small>' : "")+'</span>'+
        '<strong class="'+(s.have < s.need ? 'cover-short' : '')+'">'+s.have+
        (s.need ? ' / '+s.need+(s.have < s.need ? ' ↓' : ' ✓') : ' · No target')+'</strong></p>').join("")+'</section>');
  }
  const day = week*7+index;
  const tightest=limitingCoverInterval([...shift.values()].flat());
  const targetDay=tightest ? dayOfMinute(tightest.start) : day;
  panel(band === "Daily" ? "Daily cover" : esc(shiftLabel(band,day))+" shift", long(day), sections.join("") || '<p>No shift staffing targets apply and no roles are selected for this section.</p>',
    '<button class="btn" data-action="rules" data-target-band="'+band+'" data-target-day="'+targetDay+'">'+I("shield")+'Edit Shift Staffing Targets'+
    (targetDay!==day ? ' · '+short(targetDay) : '')+'</button>');
}
function checks() {
  const coverage=weekCoverage();
  const days=new Map();
  for (const gap of coverage.gaps) {
    if (!days.has(gap.day)) days.set(gap.day,[]);
    days.get(gap.day).push(gap);
  }
  const groups=Array.from(days,([day,items])=>
    '<section class="checks-day"><header><h3>'+I("cal")+long(day)+'</h3><span>'+countLabel(items.length,"gap","gaps")+
    '</span></header>'+items.map(g=>gapCard(g,coverage)).join("")+'</section>');
  const conflicts=issueConflicts(data,week,coverage.today);
  let empty="";
  if (!groups.length) {
    const first=Math.max(week*7,coverage.today), last=week*7+6;
    let message="No current staffing gaps for this week.", icon="shield", action="";
    if (first>last) {
      message="No current staffing gaps. Checks show current and upcoming cover.";
      icon="cal";
    } else if (!Array.from({length:last-first+1},(_,i)=>first+i).some(day=>hasStaffingTargetOnDay(data,day))) {
      message=first===week*7 ? "No shift staffing targets apply this week." : "No shift staffing targets apply for the rest of this week.";
      icon="cal";
      action = '<button class="btn" data-action="rules" data-target-day="'+first+'">'+I("shield")+'Set staffing targets</button>';
    }
    empty='<div class="check-result"><p class="checks-empty">'+I(icon)+message+'</p>'+action+'</div>';
  }
  return '<div class="pane checks-pane">'+tabTitleBar("Staffing checks")+groups.join("")+empty+
    dailyTargetsMet(coverage.details,true)+(conflicts.length ? '<section class="checks-agreements"><h3>Working agreements</h3>'+
    conflicts.map(agreementWarning).join("")+'</section>' : "")+'</div>';
}
let trainingScope = "week", trainingPerson = "", trainingStatus = "all";
const attendanceFilters = [
  ["all","All sessions"],
  ["pending","Attendance to record"],
  ["review","Attendance to review"],
  ["recorded","Attendance recorded"]
];
function chosenPeriod() {
  const signed = payrollPeriods(data.ledger).find(p => handoverChoice === p.weeks + "/" + p.version);
  const opened = handoverChoice.startsWith("unlocked/") && reopenedPeriod(data.ledger,Number(handoverChoice.slice(9)));
  if (opened) return [opened.start,opened.weeks];
  const start = payStart ?? nextPayrollStart(data.ledger,week,periodWeeks);
  return signed ? [signed.start ?? 0, signed.weeks] : [start,start+periodWeeks];
}
function inScope(day,scope) {
  if (scope === "all") return true;
  if (scope === "week") return weekOfDay(day) === week;
  const [start,end] = chosenPeriod();
  return day >= start*7 && day < end*7;
}
function periodLabel(start,end) {
  const date = (d) => dateLabel(d,{weekday:"short",day:"numeric",month:"short",year:"numeric"});
  return date(start*7) + " – " + date(end*7-1) + " · " + (end-start) + " weeks (" + (end-start)*7 + " days)";
}
function scopeTitle(scope) {
  if (scope === "week") return weekTitle();
  if (scope === "all") return "All dates";
  const [start,end] = chosenPeriod();
  return periodLabel(start,end);
}
function lockBanner(period) {
  return '<div class="pay-lock"><span><strong>Payroll locked</strong> · '+periodLabel(period.start??0,period.weeks)+
    '</span>'+(period.missingReport ? "Restore the missing signed handover to manage this period." : button("View signed handover", "lockedPay"+period.weeks, "file"))+'</div>';
}
function bookingStaffFilter(prefix, selected) {
  const search = bookingSearch[prefix];
  const matches = staffSearchMatcher(search);
  const people = search ? data.people.filter(p=>matches(staffSearchText(p))) : data.people;
  const ids = selected ? new Set([selected]) : search ? new Set(people.map(p => p.id)) : null;
  return {people, ids};
}
const bookingScopes = [["week","Selected week"],["period","Current payroll period"],["all","All dates"]];
function managementHeader(title, label, action, prefix, scope, person, stats) {
  const search = bookingSearch[prefix];
  const showMatches = search ? 'Matching “' + search + '”' : "";
  const choices = [["","All staff"]];
  if (search) choices.push(["@matches",showMatches]);
  const staff = staffSelect(prefix+"Staff", data.people, person || (search ? "@matches" : ""), {choices, picker:{matchQuery:search}});
  const selection = getPerson(person)?.name || showMatches || "All staff";
  const isTraining = prefix==="training";
  const attendance = isTraining && attendanceFilters.find(([id])=>id===trainingStatus);
  const summary = selection + " · " + bookingScopes.find(([id])=>id===scope)[1] +
    (isTraining && trainingStatus!=="all" ? " · "+attendance[1] : !isTraining && leaveTypeFilter ? " · "+leaveTypeFilter : "");
  const add = scope==="week" && payrollLocked(data.ledger,week*7) ? "" : button(label, action, "plus", "btn primary");
  return '<div class="pane">'+tabTitleBar(title, add)+stats+'<div class="tab-filters">' +
    '<button class="btn booking-filter-toggle" aria-controls="bookingFilters" aria-label="Filters, ' + esc(summary) + '" aria-expanded="' +
    (expandedBookingFilters === prefix) + '">' + I("filter") + esc(summary) + '</button>' +
    '<div class="head-fields booking-filters" id="bookingFilters">' + staff +
    select("Dates",prefix+"Scope",bookingScopes,scope) +
    (isTraining ? select("Attendance status","trainingStatus",attendanceFilters,trainingStatus) :
      select("Leave type","leaveTypeFilter",[["","All leave types"],...leaveTypes.map(type=>[type,type])],leaveTypeFilter)) + '</div></div>';
}
document.addEventListener("click", event => {
  if (event.target.closest('[data-action="allLeaveTypes"]')) {
    leaveTypeFilter="";
    content();
    const toggle=$(".booking-filter-toggle");
    (toggle?.offsetWidth && toggle.getAttribute("aria-expanded")==="false" ? toggle : $("#leaveTypeFilter"))?.focus();
    return;
  }
  if (event.target.closest('[data-action="allLeaveDates"]')) {
    leaveScope="all";
    content();
    const toggle=$(".booking-filter-toggle");
    (toggle.offsetWidth && toggle.getAttribute("aria-expanded")==="false" ? toggle : $("#leaveScope")).focus();
    return;
  }
  const reset = event.target.closest('[data-action="clearTrainingFilters"],[data-action="allTrainingDates"]');
  if (reset) {
    if (reset.dataset.action==="allTrainingDates") trainingScope="all";
    trainingStatus="all";
    trainingPerson="";
    bookingSearch.training="";
    content();
    $(".training-total").focus();
    return;
  }
  const toggle = event.target.closest(".booking-filter-toggle");
  if (toggle) {
    const open = toggle.getAttribute("aria-expanded") !== "true";
    expandedBookingFilters = open ? tab : "";
    toggle.setAttribute("aria-expanded", String(open));
  }
  document.querySelectorAll(".head-menu[open]").forEach(menu=>{
    if (!menu.contains(event.target)) menu.open = false;
  });
});
document.addEventListener("focusout", event => {
  const menu = event.target.closest(".head-menu[open]");
  if (menu && event.relatedTarget && !menu.contains(event.relatedTarget)) menu.open = false;
});
document.addEventListener("keydown", event => {
  const menu = event.target.closest(".head-menu[open]");
  if (menu && event.key === "Escape") {
    menu.open = false;
    menu.querySelector("summary").focus();
  }
});
document.addEventListener("staffmatches", event => {
  if (event.target.id !== tab+"Staff" || !Object.hasOwn(bookingSearch,tab)) return;
  bookingSearch[tab] = event.detail;
  if (tab === "leave") leaveStaff = ""; else trainingPerson = "";
  content();
  $("#"+tab+"Staff").focus();
});
function sessionAttendanceIndex(people) {
  const byPerson=new Map(people.map(person=>[person.id,person]));
  const bySession=new Map(data.sessions.map(session=>[session.id,[]]));
  for (const [key,record] of Object.entries(data.ledger.attendance)) {
    // Older records store both IDs only in the key. Either ID can contain a hyphen.
    for (let split=key.indexOf("-"); split!==-1; split=key.indexOf("-",split+1)) {
      const group=bySession.get(key.slice(0,split));
      if (!group) continue;
      const person=byPerson.get(key.slice(split+1));
      if (person) group.push({person,record});
    }
  }
  return bySession;
}
function trainingSessionRows(scope, filter = {people:data.people, ids:null}) {
  const sessions = [];
  const [start,end] = scope==="period" ? chosenPeriod() : [week,week+1];
  const matchesDay = day => scope==="all" || (day>=start*7 && day<end*7);
  const people = filter.ids ? filter.people.filter(p=>filter.ids.has(p.id)) : filter.people;
  const recordsBySession = sessionAttendanceIndex(people);
  for (const session of data.sessions) {
    const scheduled = matchesDay(session.day);
    const bookedPeople = scheduled ? session.people.filter(id=>!filter.ids || filter.ids.has(id)) : [];
    const booked = scheduled && (!filter.ids || bookedPeople.length>0);
    const pending = bookedPeople.filter(id=>!data.ledger.attendance[session.id+"-"+id]).length;
    const attendance = [];
    const review = new Set(bookedPeople.filter(id=>data.ledger.attendance[session.id+"-"+id]?.review));
    for (const {person,record} of recordsBySession.get(session.id)) {
      const facts = attendanceFacts(session,record);
      if (!matchesDay(facts.day)) continue;
      if (record.review) review.add(person.id);
      attendance.push({person,record,facts,title:attendanceTitle(session,record,person.id)});
    }
    if (booked || attendance.length) {
      const title = booked ? session.title : [...new Set(attendance.map(a=>a.title))].join(" / ");
      const day = attendance.reduce((first,a)=>Math.min(first,a.facts.day),booked ? session.day : Infinity);
      sessions.push({session,attendance,booked,bookedPeople,title,day,pending,review:review.size});
    }
  }
  sessions.sort((a,b)=>a.day-b.day || (a.session.start??0)-(b.session.start??0) || a.title.localeCompare(b.title));
  return sessions;
}
function attendanceLine({person,record,facts,title},session) {
  const {day,interval,sickInterval}=facts;
  const time=interval ?? sickInterval;
  return person.name+" · "+(sickInterval && !interval ? "Absent – sick · " : hasAttended(record) ? "Attended " : "Absent ")+short(day)+
    (time ? " · "+time.map(clock).join("–") : "")+
    (sickInterval && interval ? " · Went home sick "+sickInterval.map(clock).join("–") : "")+
    (record.unpaidIntervals?.length ? " · Unpaid "+record.unpaidIntervals.map(pair=>pair.map(clock).join("–")).join(" / ") : "")+
    (title!==session.title ? " · "+title : "")+(record.review ? " · Review required" : "");
}
function trainingSessionCard({session:s,attendance,title,pending,review,booked,day}) {
  const showScheduledDate=s.occurrence || day!==s.day || attendance.some(a=>a.facts.day!==s.day);
  const schedule=(showScheduledDate ? "Scheduled "+short(s.day)+" · " : "")+
    (s.start==null ? "Time unspecified" : sessionTime(s));
  const recorded=attendance.length;
  return '<article class="training-session listitem"><div><h4>'+esc(title)+'</h4>'+
    '<div class="training-meta"><span>'+I(showScheduledDate ? "cal" : "clock")+schedule+(!booked && s.title!==title ? " · "+esc(s.title) : "")+'</span>'+
    '<span>'+I("people")+countLabel(s.people.length,"attendee","attendees")+'</span><span>'+I("clock")+bookedTrainingDuration(s)+' per person</span></div>'+
    '<div class="training-progress">'+(pending ? '<span class="pending">'+I("clock")+pending+' awaiting attendance</span>' : "")+
    (review ? '<span class="review">'+I("alert")+review+' to review</span>' : "")+
    (recorded && !review && !pending ? '<span class="recorded">'+I("check")+'Attendance recorded</span>' : "")+'</div></div>'+
    command("View session","session",s.id,"book")+
    (recorded ? '<details class="training-records"><summary>'+countLabel(recorded,"attendance record","attendance records")+'</summary><ul>'+
      attendance.map(a=>'<li class="sub">'+esc(attendanceLine(a,s))+'</li>').join("")+'</ul></details>' : "")+'</article>';
}
const openSummaryBars = new Set();
document.addEventListener("toggle", event=>{
  const details=event.target;
  if (!details.matches("details[data-summary-bar]") || !details.isConnected) return;
  if (details.open) openSummaryBars.add(details.id);
  else openSummaryBars.delete(details.id);
},true);
function summaryMetric(symbol,label,value) {
  return '<div><dt>'+symbol+esc(label)+'</dt><dd>'+esc(value)+'</dd></div>';
}
function summaryBar({tab, region, sectionClass, totalClass="", label, value, context, disclosure, metrics, live=false}) {
  const id=tab+"Breakdown";
  const heading='<span class="summary-total '+totalClass+'"><span>'+esc(label)+'</span><strong>'+esc(value)+
    '</strong></span><small class="summary-context">'+esc(context)+'</small>';
  const body=disclosure ? '<details data-summary-bar id="'+id+'"'+(openSummaryBars.has(id) ? ' open' : '')+
    '><summary class="summary-head">'+heading+'<span class="summary-disclosure"><span>'+esc(disclosure)+'</span>'+I("down")+
    '</span></summary><dl class="summary-breakdown '+tab+'-breakdown">'+metrics+'</dl></details>' :
    '<div class="summary-head">'+heading+'</div>';
  return '<section class="summary-bar '+sectionClass+'" aria-label="'+esc(region)+'"'+
    (live ? ' aria-live="polite" aria-atomic="true" tabindex="-1"' : '')+'>'+body+'</section>';
}
function trainingSummary(sessions) {
  const people = new Set();
  let awaiting = 0, review = 0;
  for (const row of sessions) {
    for (const id of row.bookedPeople) people.add(id);
    awaiting += row.pending;
    review += row.review;
  }
  return summaryBar({
    tab:"training", region:"Training summary", sectionClass:"training-total", totalClass:"training-count", live:true,
    label:"Training sessions", value:sessions.length, context:scopeTitle(trainingScope), disclosure:"Attendance details",
    metrics:summaryMetric(I("people"),"People booked",people.size)+summaryMetric(I("clock"),"Awaiting attendance",awaiting)+
      summaryMetric(I("alert"),"Review required",review)
  });
}
function training() {
  const filter = bookingStaffFilter("training",trainingPerson);
  const sessions=trainingSessionRows(trainingScope,filter).filter(row=>{
    if (trainingStatus==="pending") return row.pending>0;
    if (trainingStatus==="review") return row.review>0;
    if (trainingStatus==="recorded") return row.attendance.length>0;
    return true;
  });
  const days = new Map();
  for (const row of sessions) {
    if (!days.has(row.day)) days.set(row.day,[]);
    days.get(row.day).push(row);
  }
  const agenda = [...days].map(([day,rows])=>'<section class="training-day"><h3>'+I("cal")+
    dateLabel(day,{weekday:"long",day:"numeric",month:"long",year:"numeric"})+'</h3>'+rows.map(trainingSessionCard).join("")+'</section>').join("");
  const filtered=filter.ids || trainingStatus!=="all";
  const emptyTitle=filtered ? "No sessions match these filters." : trainingScope==="week" ? "No training booked this week." :
    trainingScope==="period" ? "No training booked in this payroll period." : "No training sessions yet.";
  const emptyAction=filtered ? button("Clear staff and attendance filters","clearTrainingFilters","filter") :
    trainingScope==="all" ? "<p>Choose Book training to add the first session.</p>" : button("Show all dates","allTrainingDates","cal");
  return managementHeader("Training","Book training","bookTraining","training",trainingScope,trainingPerson,trainingSummary(sessions))+
    (agenda || '<div class="directory-empty">'+I("book")+'<strong>'+emptyTitle+'</strong>'+emptyAction+'</div>')+'</div>';
}
function panel(title, kicker, body, foot = "", focus = true) {
  drawer.classList.remove("at-planner-shift");
  if (drawer.hidden) originFocus = document.activeElement;
  drawer.hidden = false;
  drawer.innerHTML =
    '<div class="drawer-head window-head"><div><div class="eyebrow">' +
    kicker +
    '</div><h2 id="drawerTitle">' +
    title +
    '</h2></div><button class="iconbtn" data-action="close" aria-label="Close panel">' +
    I("x") +
    '</button></div><div class="drawer-main">' +
    body +
    "</div>" +
    (foot ? '<div class="drawer-foot">' + foot + "</div>" : "");
  if (focus) drawer.querySelector("button")?.focus({ preventScroll: true });
}
function dismissPanel() {
  if (drawer.dataset.saving) return;
  const discard=drawer.querySelector("#agencyDiscard");
  if (discard && dirty()) discard.showModal();
  else closePanel();
}
function closePanel(force = false) {
  if (!force && drawer.dataset.saving) return false;
  if (!force && dirty() && !confirm("Discard unsaved changes?")) return false;
  retryShift=null;
  staffingIntent=null;
  formChanged = false;
  active = null;
  draft = null;
  savedDraft = "";
  const returnToShift = drawer.classList.contains("at-planner-shift");
  drawer.classList.remove("at-planner-shift");
  drawer.hidden = true;
  drawer.innerHTML = "";
  document.querySelectorAll(".sel").forEach((el) => el.classList.remove("sel"));
  originFocus?.focus?.({ preventScroll: true });
  if (returnToShift && originFocus?.isConnected)
    originFocus.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "instant" });
  originFocus = null;
  return true;
}
let formChanged = false;
const dirty = () =>
  formChanged || $("#overrideFirm")?.checked || (draft && JSON.stringify(draft) !== savedDraft);
function markEditedForm(e) {
  if (e.target.matches("#targetDay,#targetBand")) return;
  if (drawer.querySelector("#decisionError")) formChanged = true;
}
drawer.addEventListener("input", markEditedForm);
drawer.addEventListener("change", e => { if (e.isTrusted) markEditedForm(e); });
window.addEventListener("beforeunload", (e) => {
  if (dirty() && !window.MaryAccess.ending) {
    e.preventDefault();
    e.returnValue = "";
  }
});
document.addEventListener(
  "click",
  (e) => {
    const target = e.target.closest("button");
    if (!target || target.closest("#connectionVeil, dialog.staff-picker, #agencyDiscard")) return;
    if (drawer.dataset.saving && (drawer.contains(target) || main.contains(target) ||
        (target.dataset.access && target.dataset.access !== "logout"))) {
      e.preventDefault();
      e.stopImmediatePropagation();
      return;
    }
    if (target.dataset.access && target.dataset.access !== "logout" && dirty()) {
      if (!closePanel()) e.stopImmediatePropagation();
      return;
    }
    if (!formChanged) return;
    if (
      target.matches(
        '[data-action="commitDecision"],[data-action="close"],[data-access],#appendLeaveDay,#reviewAgreement,[data-staff-picker-for],.booking-filter-toggle,.legend-toggle',
      )
    )
      return;
    if (!confirm("Discard unsaved form changes?")) {
      e.stopImmediatePropagation();
      return;
    }
    formChanged = false;
  },
  true,
);
let editorDutyDay;
let gapCandidates;
function editor(a,civilDay,candidates) {
  if (!closePanel()) return;
  editorDutyDay=civilDay;
  gapCandidates=candidates;
  const period = shiftLockedPeriod(data,a);
  if (period) {
    panel("Shift details",short(a.day),lockBanner(period)+"<p><strong>"+esc(getPerson(a.person).name)+" · "+
      esc(shiftLabel(a.kind,a.day))+"</strong><br>"+a.parts.map(r=>r.map(clock).join("–")).join(" / ")+"</p>"+
      outcomeLines(a,workedEntries(data).get(a.id)) + noteDisplay(data.ledger.shiftNotes?.[a.id]) +
      noteDisplay(bookingFor(data,a.id)?.absenceReason ?? data.ledger.actuals.find(r=>r.id===a.id)?.absenceReason,"Absence reason · managers only") + agreementOverrideHistory(a.id,true));
    return;
  }
  if (tab !== "rota" && !(tab === "checks" && candidates)) {
    tab = "rota";
    render();
  }
  draft = structuredClone(a);
  savedDraft = JSON.stringify(draft);
  active = "edit";
  editorForm();
  document
    .querySelector('[data-edit="' + CSS.escape(a.id || "none") + '"]')
    ?.classList.add("sel");
}
function noteDisplay(value, label = "Note") {
  return value ? '<span class="planner-note"><strong>'+esc(label)+'</strong> '+esc(value)+'</span>' : "";
}
function noteField(id,label,hint,value) {
  return '<label class="field" for="'+id+'">'+label+'</label><textarea class="planner-note-input" id="'+id+
    '" rows="2" maxlength="1000" aria-describedby="'+id+'Help">'+esc(value ?? "")+'</textarea>'+
    '<p class="sub" id="'+id+'Help">'+hint+'</p>';
}
function shiftNoteField(value) {
  return noteField("shiftNote","Note (optional)","Everyone with access to the staff planner can read this note once the week is published.",value);
}
function absenceReasonField(value) {
  return noteField("absenceReason","Absence reason (optional)","Visible only in the manager workspace.",value);
}
function shiftNoteForm(id) {
  const shift=data.shifts.find(s=>s.id===id);
  decisionForm("Note",esc(getPerson(shift.person).name)+" · "+short(shift.day),shiftNoteField(data.ledger.shiftNotes?.[id]),
    () => ({type:"shiftNote",id,shiftNote:$("#shiftNote").value}));
}
function field(label, id, value, type = "text", attr = "") {
  return (
    '<label class="field">' +
    label +
    '<input id="' +
    id +
    '" type="' +
    type +
    '" value="' +
    esc(value) +
    '" ' +
    attr +
    "></label>"
  );
}
function staffSelect(id, people, value, {choices=[], label=p=>p.name, searchAlias, picker=true}={}) {
  const options = [...choices, ...[...people].sort(comparePlannerStaff).map(p=>[p.id,label(p),searchAlias?.(p)])];
  return select("Staff member", id, options, value, picker);
}
function alphabeticalSelect(label, id, options, value) {
  const ordered = [...options].sort(([a, nameA], [b, nameB]) =>
    a === "" ? -1 : b === "" ? 1 : nameA.localeCompare(nameB, "en-GB", {sensitivity:"base", numeric:true}));
  return select(label, id, ordered, value);
}
function select(label, id, options, value, staffPicker = false, describedBy = "") {
  return (
    '<label class="field"><span>' + label + '</span><select id="' +
    id + '"' + (describedBy ? ' aria-describedby="'+esc(describedBy)+'"' : "") + (staffPicker ? ' data-staff-picker aria-haspopup="dialog"' : '') +
    (staffPicker?.matchQuery != null ? ' data-match-query="' + esc(staffPicker.matchQuery) + '"' : '') +
    (staffPicker?.searchLabel ? ' data-search-label="' + esc(staffPicker.searchLabel) + '"' : '') + '>' +
    options
      .map(
        ([v, l, alias]) =>
          '<option value="' + esc(v) + '"' +
          (alias ? ' data-search-alias="' + esc(alias) + '"' : '') + ' ' +
          (String(v) === String(value) ? "selected" : "") +
          ">" +
          esc(l) +
          "</option>",
      )
      .join("") +
    "</select></label>"
  );
}
function splitDateChoice(id,value) {
  return select("Second interval starts",id,[["","Use the order of the clock times"],["0","Same date as first interval"],
    ["1","Following date"]],value ?? "");
}
function pickerRoleLabel(person,day,original) {
  return person.name+" · "+roleText(allocationRole(data,{person:person.id,day},original));
}
function refreshPickerRoles(select,day,original) {
  if (!Number.isInteger(day)) return;
  for (const option of select.options) {
    if (option.value) option.textContent=pickerRoleLabel(getPerson(option.value),day,original);
  }
}
function shiftLeaveActions(a) {
  const linked=(data.ledger.bookings ?? []).filter(b=>b.rows.some(r=>r.shift===a.id));
  const buttons=linked.map(b=>command(b.category==="Sick leave" ? "Amend sickness" :
    linked.length===1 ? "Manage leave" : "Amend "+b.category.toLowerCase(),"booking",b.id,
    b.category==="Sick leave" ? "heart" : "cal"));
  if (linked.every(b=>b.category==="Annual leave" && b.week==null)) {
    const actual=data.ledger.actuals.find(r=>r.id===a.id);
    const hasSickness = (actual?.absence?.category ?? actual?.category) === "Sick leave";
    buttons.push(command(hasSickness ? "Amend sickness" : "Record sickness", "sickness", a.id, "heart"));
  }
  if (linked.every(b=>b.category==="Sick leave")) {
    const entry=recordedLeaveEntry(data.ledger.actuals.find(r=>r.id===a.id));
    buttons.push(entry && entry.category!=="Sick leave" ? command("View recorded leave","payleave",a.id,"cal") : command("Book leave","shiftleave",a.id,"cal"));
  }
  return buttons.join("");
}
function shiftOutcomePanel(shift) {
  const [, icon] = styleOf(shift.kind);
  const times = shift.parts.map(part => part.map(clock).join("–")).join(" / ");
  const attendance = bookingFor(data, shift.id) ? "" :
    command("Record attendance", "shiftattendance", shift.id, "clock");
  const credits = alongsideCredits().filter(credit => credit.shift.id === shift.id)
    .map(credit => command(credit.label, "booking", credit.booking.id, "cal")).join("");
  return '<section class="outcome"><header class="outcome-heading">' + I(icon) +
    '<div><strong>Planned ' + esc(roleText(assignedRole(data, shift))) + '</strong>' +
    '<div class="outcome-time">' + esc(shiftLabel(shift.kind,shift.day)) + ' · ' + times + '</div></div></header>' +
    outcomeLines(shift, workedEntries(data).get(shift.id)) +
    '<div class="outcome-actions">' + attendance +
    '<div class="outcome-leave-actions">' + shiftLeaveActions(shift) + '</div>' +
    credits + '</div></section>';
}
function editorForm(focus = true) {
  const a = draft, original=data.shifts.find(s=>s.id===a.id);
  const times = a.parts
    .map(
      (r, i) =>
        '<div class="pair">' +
        field(
          i ? "Second start" : "Start time",
          "start" + i,
          clock(r[0]),
          "time",
          "required",
        ) +
        field(
          i ? "Second finish" : "Finish time",
          "end" + i,
          clock(r[1]),
          "time",
          "required",
        ) +
        "</div>",
    )
    .join("");
  panel(
    a.id ? "Edit shift" : "Add shift",
    validDay(a.day) ? short(a.day) : "Choose a shift date",
    '<div id="impact"></div>' +
      '<div id="agreementException" hidden><label class="attendee"><input type="checkbox" id="overrideFirm">Override the listed firm restrictions for this shift</label>' +
      '<label class="field" id="exceptionReasonField" hidden>Manager reason<input id="exceptionReason" maxlength="500"></label></div>' +
      agreementOverrideHistory(a.id) +
      (a.id ? noteDisplay(data.ledger.shiftNotes?.[a.id]) +
        command(data.ledger.shiftNotes?.[a.id] ? "Edit note" : "Add note", "shiftnote", a.id, "note") : "") +
      (a.id && a.status === "Confirmed" ? shiftOutcomePanel(a) : "") +
      '<fieldset><legend>Shift details</legend>'+staffSelect(
        "who",
        (gapCandidates ?? data.people).filter(p=>!isArchived(data,p.id) || p.id===a.person),
        a.person, {label:p=>pickerRoleLabel(p,a.day,original)},
      ) +
      dateField("Shift date", "when", a.day) +
      select(
        "Shift type",
        "kind",
        bookingChoices(a.day,original),
        a.kind,
      ) +
      '</fieldset><fieldset><legend>Working times</legend>'+times + (a.kind==="Split" ? splitDateChoice("secondDayOffset",a.secondDayOffset) : "") +
      '<p class="badge-line" id="creditHint" aria-live="polite"></p></fieldset>' +
      (a.id ? "" : shiftNoteField(a.shiftNote)) +
      '<div id="error" role="alert" class="err"></div>',
    (a.id ? command("Delete shift", "withdraw", a.id, "trash") : "") +
      button("Cancel", "close", "x") +
      button('<span id="shiftSaveLabel">Save shift</span>', "save", "check", "btn primary"),
    focus,
  );
  refreshBookingTypes($("#kind"),a.day,original);
  impact();
}
function sync() {
  if (!draft || !$("#who")) return;
  Object.assign(draft, {
    person: $("#who").value,
    day: readDay("when"),
    kind: $("#kind").value,
    status: "Confirmed",
    parts: draft.parts.map((_, i) =>
      [$("#start" + i).value, $("#end" + i).value].map((t) =>
        t ? minutes(t) : NaN,
      ),
    ),
  });
  if ($("#shiftNote")) draft.shiftNote=$("#shiftNote").value;
  if (draft.kind==="Split" && $("#secondDayOffset")?.value) draft.secondDayOffset=Number($("#secondDayOffset").value);
  else delete draft.secondDayOffset;
  try {
    draft.credit = shiftCredit(draft.parts);
  } catch {
    draft.credit = NaN;
  }
}
function agreementOverrideHistory(id, readOnly = false) {
  const history = (data.ledger.agreementOverrides ?? []).filter(o => o.shift === id);
  if (!history.length) return "";
  return '<details><summary>Override history</summary>' + history.map(o =>
    '<p>' + esc(o.stamp.replace("T"," ").slice(0,16)) + ' UTC · ' + esc(o.actor) + ' · ' + esc(o.status) + '</p><p>' +
    esc(o.summary) + '</p><p>' + esc(o.reason) + '</p>' +
    (o.endedBy ? '<p>Withdrawn by ' + esc(o.endedBy) + ' · ' + esc(o.endedAt.slice(0,10)) + '</p>' : "") +
    (!readOnly && o.status === "Approved" ? command("Withdraw override", "withdrawapproval", o.id, "unavailable") : "")).join("") + '</details>';
}
function pendingAgreementOverride() {
  if ($("#overrideFirm")?.checked)
    return {rev:Number($("#agreementException").dataset.rev), reason:$("#exceptionReason").value.trim()};
}
let reviewedStaffing, staffingIntent;
function impact() {
  reviewedStaffing=undefined;
  const a = draft,
    box = $("#impact");
  if (!box) return;
  $("#creditHint").textContent = Number.isFinite(a.credit)
    ? "Credited hours · " + hours(a.credit) + " h" : "Enter start and finish times.";
  const exception = $("#agreementException");
  const agreementScope = JSON.stringify([data.ledger.rev, a.person, a.day, a.kind, a.parts]);
  if (exception.dataset.review !== agreementScope) {
    $("#overrideFirm").checked = false;
    $("#exceptionReason").value = "";
    exception.dataset.review = agreementScope;
    exception.dataset.rev = String(data.ledger.rev);
  }
  const approval = pendingAgreementOverride();
  $("#exceptionReasonField").hidden = !approval;
  $("#shiftSaveLabel").textContent = approval ? "Override and save shift" : "Save shift";
  try {
    validate(data,{...a,status:"Confirmed"},{agreementOverride:approval});
    exception.hidden = !agreementConflicts(data,a).some(c => c.firm);
    if (a.kind==="Split") $("#creditHint").textContent+=" · Second interval starts "+long(dayOfMinute(ranges(a)[1][0]));
  } catch (e) {
    exception.hidden = !e.agreementConflict && !approval;
    box.innerHTML =
      '<div class="impact warn"><div class="impact-title">' +
      I("alert") +
      "Check shift details</div>" +
      esc(e.message) +
      "</div>";
    return;
  }
  const original = data.shifts.find((s) => s.id === a.id);
  const proposed={...a,status:"Confirmed"};
  if (staffingIntent?.person!==a.person || staffingIntent.day!==a.day)
    staffingIntent={person:a.person,day:a.day,role:allocationRole(data,proposed,original)};
  const {next:d,days,relevant,targetDays,clearedGaps,review:staffingReview}=projectedShift(data,original,proposed,staffingIntent.role);
  reviewedStaffing=staffingReview;
  const shiftRole=assignedRole(d,proposed);
  const review=d.ledger.actuals.find(r=>r.id===a.id)?.review;
  if (days.every(day=>day<londonDay()) && !relevant.length && !review && shiftRole===staffingIntent.role) {
    box.innerHTML=agreementConflicts(data,a).map(c=>'<p class="impact">'+esc(c.text)+"</p>").join("");
    return;
  }
  box.innerHTML =
    '<div class="impact ' +
    (relevant.length ? "warn" : "") +
    '"><div class="impact-title">' +
    I(relevant.length ? "alert" : "shield") +
    (relevant.length ? "Gaps remaining if you save this shift" :
      clearedGaps===1 ? "Saving this shift would fill the gap" :
      clearedGaps>1 ? "Saving this shift would fill the remaining gaps" :
      targetDays.length ? "Cover would remain sufficient after saving" : "Staffing check") +
    "</div>" +
    (shiftRole!==staffingIntent.role ? "<p>The assigned role changed from "+esc(roleText(staffingIntent.role))+" to "+
      esc(roleText(shiftRole))+". Saving will allocate this duty as "+esc(roleText(shiftRole))+".</p>" : "") +
    (review ? "<p>Attendance needs review after saving. This shift supplies no confirmed cover until attendance is reconfirmed.</p>" : "") +
    (relevant.length
      ? relevant
          .map(
            (x) =>
              esc(gapName(x)) +
              " cover is " +
              x.have +
              " of " +
              x.need +
              " · <strong>" +
              short(x.day)+" "+esc(gapTime(x)) +
              "</strong>.",
          )
          .join("<br>")
      : !targetDays.length
        ? "No shift staffing target is set for this role."
        : "With this shift, the " +
          esc(roleText(shiftRole)) +
          " minimum is met for " +
          targetDays.map(short).join(" and ") +
          ".") +
    "</div>" +
    agreementConflicts(data, a)
      .map((c) => '<div class="impact warn">' + esc(c.text) + "</div>")
      .join("");
}
function quickShift(person, day = week * 7) {
  if (!closePanel()) return;
  const kinds = activeShiftKinds(data.ledger,day);
  if (!kinds.length) return noShiftTypes();
  if (!activeStaff().length) return agencyForm({day});
  active = "quick";
  const people = activeStaff().filter((p) => p.eligible);
  const matchesQuery = staffSearchMatcher(query);
  const matches = people.filter(
    (p) =>
      (!role || roleOn(data, p, day) === role) &&
      matchesQuery(staffSearchText(p)),
  );
  const selected = person || (matches.length === 1 ? matches[0].id : "");
  panel(
    "Add shift",
    long(day),
    '<div class="directory-form quick-form"><div class="directory-section">'+staffSelect(
      "quickPerson",
      people,
      selected, {choices:[["","Choose a staff member"]],label:p=>pickerRoleLabel(p,day)},
    ) +
      dateField("Shift date", "quickDay", day) + '</div>'+
      '<section class="directory-section"><h3>'+I("clock")+'Quick add</h3><p id="quickHint" class="sub" role="status"></p>'+
      '<div class="quick-shifts" id="quickOptions"></div>'+
      '<button class="btn quick-custom" data-action="quickDetails">'+I("sliders")+'<span><strong>Customise shift</strong><small>Change times, split a shift or add a note</small></span>'+I("right")+'</button>'+
      '</section></div><div id="error" class="err" role="alert"></div>',
    button("Book agency cover","quickAgency","people")+button("Cancel","close","x"),
  );
  const candidate = (kind) => {
    const [s, e] = shiftTemplates(data, readDay("quickDay"))[kind];
    const parts = kind === "Split" ? [[s,e],[960,1080]] : [[s,e]];
    return {
      id: null,
      rev: 0,
      person: $("#quickPerson").value,
      day: readDay("quickDay"),
      kind, parts, credit:shiftCredit(parts),
      status: "Confirmed",
      reason: "",
    };
  };
  function quickOption(kind,locked) {
    const shift=candidate(kind);
    let disabled=!shift.person || locked, review=false, note="";
    if (!disabled) {
      try {
        validate(data,shift);
        note=agreementConflicts(data,shift).map(c=>c.text).join(" · ");
      } catch (e) {
        review=!!e.agreementConflict;
        disabled=!review;
        note=review ? "Outside agreement" : e.message;
      }
    }
    return {shift,disabled,review,note};
  }
  function options() {
    $("#error").textContent = "";
    const date=readDay("quickDay"), valid=validDay(date), person=$("#quickPerson").value;
    const locked=valid && payrollLocked(data.ledger,date);
    const choices=valid ? activeShiftKinds(data.ledger,date).filter(id=>!isFixedShiftKind(id)).map(kind=>quickOption(kind,locked)) : [];
    const allBlocked=choices.length>0 && choices.every(c=>c.disabled);
    const sharedReason=allBlocked && choices.every(c=>c.note===choices[0].note) ? choices[0].note : "";
    drawer.querySelector(".eyebrow").textContent=valid ? long(date) : "Week planner";
    drawer.querySelector('[data-action="quickDetails"]').disabled = !person || !valid || locked;
    drawer.querySelector('[data-action="quickAgency"]').disabled = !valid || locked;
    let hint="Select an available shift to add it immediately.";
    if (!valid) hint="Choose a valid shift date.";
    else if (locked) hint="Payroll is locked for this date. Choose a date in an open period.";
    else if (!people.length) hint="No eligible staff. You can book agency cover for this date.";
    else if (!person) hint="Choose a staff member to enable shift booking.";
    else if (!choices.length) hint="No shift templates are available for this date. Use Customise shift to enter times.";
    else if (allBlocked) hint=sharedReason || "No quick-add shifts are available for this person and date.";
    else if (choices.every(c=>c.review || c.disabled)) hint="Select a shift marked outside agreement to review its restriction.";
    $("#quickHint").textContent=hint;
    $("#quickOptions").innerHTML=choices.map(({shift,disabled,review,note})=>{
      const [style,icon]=styleOf(shift.kind), kind=esc(shift.kind);
      return '<button class="quick-choice '+style+'" data-quick="'+kind+'"'+(disabled ? ' disabled' : '')+
        (review ? ' data-review-kind="'+kind+'" title="View the agreement restriction"' : '')+'>'+
        '<strong>'+I(icon)+esc(shiftLabel(shift.kind,date))+'</strong>'+
        '<div class="quick-times"><span>'+esc(briefDutyTime(ranges(shift),date))+'</span>'+
        (review ? "" : '<b>'+hours(shift.credit)+' h</b>')+'</div>'+
        (note && !sharedReason ? '<small>'+esc(note)+(review ? I("right") : "")+'</small>' : "")+'</button>';
    }).join("");
  }
  $("#quickPerson").onchange = options;
  $("#quickDay").onchange = () => {
    refreshPickerRoles($("#quickPerson"),readDay("quickDay"));
    options();
  };
  $("#quickOptions").onclick = (ev) => {
    const review = ev.target.closest("[data-review-kind]");
    if (review) {
      editor(candidate(review.dataset.reviewKind));
      $("#overrideFirm")?.focus();
      return;
    }
    const b = ev.target.closest("[data-quick]");
    if (b && !b.disabled) save(candidate(b.dataset.quick));
  };
  drawer.querySelector('[data-action="quickDetails"]').onclick = () => {
    editor(candidate("Custom"));
  };
  options();
  if (!selected) $("#quickPerson").focus();
  else
    drawer
      .querySelector("[data-quick]:not(:disabled)")
      ?.focus({ preventScroll: true });
}

function newShift(person, day, patch, candidates) {
  editor({
    id: null,
    person: person || activeStaff()[0]?.id,
    day: day ?? week * 7,
    reason: "",
    status: "Confirmed",
    rev: 0,
    ...patch,
  },undefined,candidates);
}
function sessionPanel(id) {
  const s = data.sessions.find((x) => x.id === id);
  if (!s || !closePanel()) return;
  if (tab!=="training") openRecordWorkspace("training",s.day,"");
  active = "session";
  auditView("session",null,s.day,s.day,s.id).catch(e=>toast(e.message));
  const period = trainingBookingLock(data,s);
  const deletionLock = period || trainingLockedPeriods(data,s)[0];
  const conflicts=conflictingAttendance(data,{session:id});
  const bookedIds=new Set(s.people);
  const participants=data.people.filter(p=>bookedIds.has(p.id) || data.ledger.attendance[s.id+"-"+p.id]).sort(comparePlannerStaff);
  const needTimes=participants.filter(p=>attendanceNeedsTimes(data,s,p.id));
  panel(
    esc(s.title),
    dateLabel(s.day,{weekday:"long",day:"numeric",month:"long",year:"numeric"}),
    '<div class="training-detail-meta">'+I("clock")+(s.start==null ? "Time unspecified" : sessionTime(s))+
      ' · '+bookedTrainingDuration(s)+' per person</div>'+
      conflicts.map(c=>'<p class="impact">'+esc(c.person+" · "+short(c.day)+" · "+c.reason)+"</p>").join("") +
      (needTimes.length
        ? '<p class="impact">Training timing unresolved. Enter attendance times or record absence for '+needTimes.map(p=>esc(p.name)).join(", ")+'.</p>'
        : "") +
      (period ? lockBanner(period) : "") +
      (!period && deletionLock ? '<p class="sub">Deleting this session would remove attendance from the signed handover for '+
        periodLabel(deletionLock.start??0,deletionLock.weeks)+'.</p>' : "") +
      '<section class="window-group"><h3 class="window-group-head">'+I("people")+'Attendees <span class="rolecount">'+participants.length+'</span></h3>'+
      participants.map(({id,name}) => {
          const a = data.ledger.attendance[s.id + "-" + id];
          const facts = a && attendanceFacts(s,a);
          const title = a && attendanceTitle(s,a,id);
          return (
            '<div class="listitem training-attendee"><strong>' +
            esc(name) +
            "</strong>" +
            (a?.review
              ? '<span class="segment away">Attendance review required</span>'
              : "") +
            (!bookedIds.has(id) ? " · Removed from booking" : "") +
            '<p class="sub">' +
            (facts
              ? attendanceSummary(facts) + " · " + short(facts.day) +
                (facts.interval ? " · " + facts.interval.map(clock).join("–") : "") +
                (title !== s.title ? " · " + esc(title) : "") +
                (a.reason ? " · " + esc(a.reason) : "")
              : "Awaiting attendance") +
            "</p>" + (a?.absenceReason ? noteDisplay(a.absenceReason,"Absence reason · managers only") : "") +
            (a?.history?.length
              ? "<details><summary>Previous decisions</summary>" +
                a.history
                  .map(
                    (h) =>
                      "<p>" +
                      short(h.recordedDay ?? h.session.day) +
                      " · " +
                      esc(h.session.title) +
                      " · " +
                      attendanceSummary({sickInterval:h.sickInterval,unpaidIntervals:h.unpaidIntervals,minutes:h.attendanceMinutes ?? h.attended, paidMinutes:paidTrainingMinutes(h), recordedOnly:h.attendanceMinutes==null}) + " · " +
                      esc(h.reason) +
                      "</p>",
                  )
                  .join("") +
                "</details>"
              : "") +
            (!canRecordAttendance(data,s,id) ? "" : '<button class="btn" data-attend="' +
            esc(s.id+","+id) + '">' + I("clock") + (a?.review ? "Review attendance" : a ? "Edit attendance" : "Record attendance") + '</button>') + "</div>"
          );
        })
        .join("")+'</section>'+
      (deletionLock ? "" : '<div class="session-removal">'+command("Delete training session","deletesession",s.id,"trash")+'</div>'),
    period ? "" : command("Amend training session","editsession",s.id,"pencil","btn primary"),
  );
}
function attendanceSummary({minutes,paidMinutes,recordedOnly,sickInterval,unpaidIntervals}) {
  if (sickInterval && !minutes) return "Absent – sick · "+sickInterval.map(clock).join("–");
  const attendance = recordedOnly
    ? countLabel(hours(minutes),"hour","hours")+" of recorded attendance credit"
    : countLabel(minutes,"minute","minutes")+" attended";
  return attendance+" · "+countLabel(hours(paidMinutes),"paid hour","paid hours")+
    (sickInterval ? " · Went home sick "+sickInterval.map(clock).join("–") : "")+
    (unpaidIntervals?.length ? " · Unpaid "+unpaidIntervals.map(pair=>pair.map(clock).join("–")).join(" / ") : "");
}
function attendanceForm(session,person,record,fromSickness=false) {
  const saved=attendanceFacts(session,record);
  const retained=saved.event;
  const legacy=saved.recordedOnly;
  const choices = [["full","Full session"],["missed","Arrived late or left early"],["leftSick","Went home sick"],["sick","Sick for whole session"],["absent","Did not attend"]];
  const hasShift=data.shifts.some(shift=>shift.person===person && shift.status==="Confirmed" &&
    coverRanges(shift,data.ledger.actuals.find(entry=>entry.id===shift.id)).some(([lo,hi])=>
      [retained,session].some(event=>overlaps([lo,hi],[event.day*1440+(event.start ?? 0),event.day*1440+(event.end ?? 1440)]))));
  if (hasShift || retained.start==null || (record?.attendedInterval && !record.unpaidIntervals))
    choices.push(["partial",hasShift ? "Attended part, otherwise on shift" : "Record attended times only"]);
  if (legacy) choices.push(["recorded","Keep previously recorded hours"]);
  const initial = saved.sickInterval ? (saved.interval ? "leftSick" : "sick") : fromSickness && !record ? "sick" : record?.fullAttendance ? "full" :
    record?.unpaidIntervals ? "missed" : record?.attendedInterval ? "partial" : record?.attended===0 ? "absent" : legacy ? "recorded" : "full";
  const savedStart=record && Math.min(...[saved.interval,saved.sickInterval,...(saved.unpaidIntervals ?? [])].filter(Boolean).map(pair=>pair[0]));
  function event() { return $("#attDate")?.value==="new" ? session : retained; }
  function draftAttendance() {
    const mode=$("#attMode").value;
    const timed=["partial","missed","leftSick"].includes(mode);
    return {type:"attendance",session:session.id,person,keepDate:$("#attDate")?.value!=="new",attendanceMode:mode,
      ...(!$("#trainingSickStart").hidden ? {scheduledStart:minutes($("#sickTrainingStart").value)} : {}),
      ...(!$("#trainingAbsenceReason").hidden ? {absenceReason:$("#absenceReason").value} : {}),
      ...(mode==="recorded" ? {attended:record.attended} : {}),
      ...(timed ? {attendStart:minutes($("#attStart").value),attendEnd:minutes($("#attEnd").value)} : {})};
  }
  let lockData=data;
  function update(latest) {
    if (latest?.ledger) lockData=latest;
    const mode=$("#attMode").value;
    $("#trainingAbsenceReason").hidden=!["absent","sick","leftSick"].includes(mode);
    $("#trainingSickStart").hidden=!["sick","leftSick","missed"].includes(mode) || event().start!=null;
    $("#attTimes").hidden=mode==="sick" || mode==="absent" || mode==="recorded" || (mode==="full" && event().start==null);
    const input=draftAttendance();
    const current=lockData.sessions.find(s=>s.id===session.id);
    showDecisionLock(current && trainingLockedPeriods(lockData,current,person,input)[0]);
    try {
      const facts=projectTrainingAttendance(session,record,input);
      if (facts.sickInterval) {
        const impact=trainingSickImpact(lockData,session,person,facts);
        const sickSummary=impact.sick
          ? hours(impact.sick)+" h of sick leave for this session"+(impact.care ? ", including "+hours(impact.care)+" h moved from care." : ".")
          : "0 additional sick hours for this session.";
        $("#attendanceSummary").textContent=(facts.interval ? hours(facts.paidMinutes)+" h paid training · " : "")+sickSummary+
          (facts.unpaidIntervals?.length ? " Unpaid "+facts.unpaidIntervals.map(pair=>pair.map(clock).join("–")).join(" / ")+ "." : "");
      } else $("#attendanceSummary").textContent=attendanceSummary(facts);
      let hint="";
      if (mode==="full" && unknownLearning(data,facts.event,person))
        hint="Enter the attended times to reconcile this session with care on the same date.";
      if (mode==="leftSick" && hasShift)
        hint="Sickness here ends with the training session. Record any further sickness on the shift.";
      $("#attHint").textContent=hint;
    } catch (e) {
      $("#attendanceSummary").textContent="";
      $("#attHint").textContent=e.message;
    }
  }
  function times(pair) {
    $("#attStart").value=pair?.[0]!=null ? clock(pair[0]) : "";
    $("#attEnd").value=pair?.[1]!=null ? clock(pair[1]) : "";
  }
  decisionForm("Training attendance",esc(getPerson(person).name)+" · "+esc(attendanceTitle(session,record,person))+" · "+short(saved.day),
    (record?.review ? select("Post reviewed attendance to","attDate",[
      ["original","Recorded date · "+short(saved.day)],["new","Session date · "+short(session.day)]],"original") : "")+
    select("Attendance","attMode",choices,initial)+
    '<div id="trainingSickStart">'+field("Scheduled training start","sickTrainingStart",Number.isFinite(savedStart) ? clock(savedStart) : "","time")+'</div><div class="pair" id="attTimes">'+
    field("Attendance start","attStart","","time")+field("Attendance finish","attEnd","","time")+'</div>'+
    '<p class="sub" id="attHint" aria-live="polite"></p>'+
    '<div id="trainingAbsenceReason">'+absenceReasonField(record?.absenceReason)+'</div>'+
    (record && saved.paidMinutes!==quarter(saved.minutes) ? '<p class="sub">This record includes '+hours(saved.paidMinutes)+' h of training pay. Saving recalculates it from attendance.</p>' : '')+
    '<p id="attendanceSummary" aria-live="polite"></p>',() => {
      const input=draftAttendance();
      return {...input,attended:projectTrainingAttendance(session,record,input).attended};
    },decisionActions("Save attendance","check"));
  refreshAttendanceLock=update;
  times(record?.attendedInterval ?? [event().start,event().end]);
  $("#attDate")?.addEventListener("change",()=>{
    if ($("#attMode").value==="full") times([event().start,event().end]);
    update();
  });
  $("#attMode").onchange=()=>{ if ($("#attMode").value==="full") times([event().start,event().end]); update(); };
  for (const id of ["attStart","attEnd"]) $("#"+id).oninput=()=>{ if ($("#attMode").value==="full") $("#attMode").value="missed"; update(); };
  $("#sickTrainingStart").oninput=update;
  update();
}
function dayPanel(d) {
  if (!closePanel()) return;
  active = "day";
  const coverage=weekCoverage(weekOfDay(d));
  const gapCards=coverage.gaps.map(g=>gapCard(g,coverage,d)).join("");
  const sh = dayAssignments(data, d);
  const agencies=agencyBookings().filter(b=>ranges(b).some(pair=>overlaps(pair,[d*1440,(d+1)*1440])));
  const outcomes=new Map(data.ledger.actuals.map(row=>[row.id,row]));
  const credits=alongsideCredits();
  panel(
    long(d),
    "Day view",
    (d < londonDay() ? "" : '<h3 class="window-group-head">'+I("shield")+'Cover intervals</h3>' +
      (gapCards ? '<div class="day-gaps">'+gapCards+'</div>' : '<div class="impact">'+(hasStaffingTargetOnDay(data,d) ? "All shift staffing targets met." : "No shift staffing targets apply on this date.")+'</div>') +
      dailyTargetsMet(coverage.details.filter(s=>s.day===d),false)) +
      '<h3 class="window-group-head">'+I("clock")+
      countLabel(sh.length+agencies.filter(agencyOnDuty).length, "scheduled shift", "scheduled shifts") + "</h3>" +
      agencies.map(agencyChip).join("")+
      sh
        .map(
          ({ shift: a, available, work, carryIn, exclusion }) =>
            '<div class="dayline"><span>' +
            '<strong>'+esc(getPerson(a.person).name)+'</strong><small>'+esc(roleText(assignedRole(data,a)))+'</small>' +
            (carryIn ? "Carry-in · " : "") +
            (a.status === "Requested" ? "Legacy request · " : "") +
            (available.length
              ? available.map(([s, e]) => clock(s) + "–" + clock(e)).join(" / ")
              : work.length && exclusion ? esc(exclusion)+" · Duty "+work.map(dutyTime).join(" / ")
              : work.length ? "No confirmed interval of floor cover · Duty "+work.map(([s,e])=>clock(s)+"–"+clock(e)).join(" / ")+" affected by training"
                : "No confirmed interval") +
            "</span>" +
            shiftChip(a,outcomes.get(a.id),
              credits.filter(c=>c.shift.id===a.id),d)+
            "</div>",
        )
        .join(""),
  );
  recordRead("day",null,d,d);
}
function rulePanel(day, band) {
  if (!closePanel()) return;
  active = "rules";
  targetDrafts = new Map();
  targetForm(day, band);
}
async function reloadSavedShift(shift) {
  try {
    await reload();
    return true;
  } catch {
    closePanel(true);
    if (tab !== "checks") {
      tab = "rota";
      week = weekOfDay(shift.day);
    }
    weekMemo = null;
    panel(
      "Shift saved",
      "Working rota",
      "<p>The shift was saved. The updated rota could not be loaded.</p>",
      button("Reload saved rota", "recoverSaved", "refresh", "btn primary"),
    );
    return false;
  }
}
let retryShift=null;
async function save(a) {
  if (retryShift) a=retryShift;
  else if (!a) {
    sync();
    a = structuredClone(draft);
    delete a.agreementOverride;
    const approval = pendingAgreementOverride();
    if (approval) a.agreementOverride = approval;
  }
  const controls = Array.from(
    drawer.querySelectorAll("button,input,select,textarea"),
  ).filter((el) => !el.disabled);
  if (drawer.dataset.saving) return;

  try {
    // The server checks the current training capacity on submission and audits a payroll refusal.
    if (!retryShift) validate(data, a, {checkTrainingCapacity:false, agreementOverride:a.agreementOverride});
    const pickup = retryShift ? retryShift.pickup : annualPickup(data,a);
    if (!retryShift && pickup && !confirm(getPerson(a.person).name+" already has annual leave booked. Add this "+
      hours(a.credit)+" h shift and keep the booked leave?")) return;
    drawer.dataset.saving = "true";
    controls.forEach((el) => (el.disabled = true));

    const request=retryShift ?? {...a,operation:crypto.randomUUID(),pickup,
      intendedRole:active==="edit" ? staffingIntent?.role : roleOn(data,getPerson(a.person),a.day),
      ...(active==="edit" ? {reviewedStaffing} : {})};
    let receipt;
    try {
      receipt=await api("shift",request);
      retryShift=null;
    } catch (error) {
      if (!error.status) {
        retryShift=request;
        panel("Confirm shift save","Working rota",
          '<p id="error">The response was lost. Retry the same save to confirm the shift and revision.</p>',
          button("Retry same save", "save", "refresh", "btn primary"));
        return;
      }
      if (retryShift) {
        draft=structuredClone(a);
        active="edit";
        editorForm();
      }
      retryShift=null;
      throw error;
    }
    if (!(await reloadSavedShift(a))) return;
    closePanel(true);
    const member = getPerson(a.person);
    if (tab !== "checks") {
      tab = "rota";
      revealShiftRow({ ...a, id: receipt.id });
      week = weekOfDay(a.day);
    }
    render(true);
    toast(member.name+" · "+shiftLabel(a.kind,a.day)+" · "+short(a.day)+" saved"+(receipt.rev ? " · Revision "+receipt.rev : ""));
  } catch (e) {
    const err = $("#error");
    if (err) {
      err.textContent = e.message;
      err.scrollIntoView({ block: "nearest" });
    }
    const b = drawer.querySelector('[data-action="save"]');
    if (b) b.disabled = false;
    if (e.status === 409) {
      if (active==="quick") {
        staffingIntent={person:a.person,day:a.day,role:roleOn(data,getPerson(a.person),a.day)};
        draft=structuredClone(a);
        savedDraft=JSON.stringify(a);
        gapCandidates=null;
        active="edit";
        editorForm();
        $("#error").textContent=e.message;
      }
      await reload();
      render(true);
      if (draft && (!draft.id || data.shifts.some(shift=>shift.id===draft.id))) {
        refreshPickerRoles($("#who"),draft.day,data.shifts.find(s=>s.id===draft.id));
        impact();
        $("#impact")?.scrollIntoView({block:"nearest"});
      }
    }
  } finally {
    delete drawer.dataset.saving;
    controls.forEach((el) => (el.disabled = false));
  }
}
document.addEventListener("click", async (ev) => {
  const b = ev.target.closest("button");
  if (!b) return;
  const cmd = b.dataset.action;
  if (b.classList.contains("gap-toggle")) {
    const detail=document.getElementById(b.getAttribute("aria-controls"));
    detail.hidden=!detail.hidden;
    b.setAttribute("aria-expanded",String(!detail.hidden));
    return;
  }
  if (b.dataset.directorySection) { switchDirectorySection(b.dataset.directorySection); return; }
  if (cmd==="addAgencyProfile" || b.dataset.agencyprofile || b.dataset.agencyworkernew || b.dataset.agencyworkerprofile) {
    if (!closePanel()) return;
    const dir=readAgencyDirectory(data.ledger);
    if (cmd==="addAgencyProfile") directoryProfile("agencyProfile");
    else if (b.dataset.agencyworkernew) directoryProfile("agencyWorkerProfile",null,b.dataset.agencyworkernew);
    else {
      const isAgency=!!b.dataset.agencyprofile;
      const record=(isAgency ? dir.agencies : dir.workers).find(r=>r.id===(b.dataset.agencyprofile || b.dataset.agencyworkerprofile));
      if (record) directoryProfile(isAgency ? "agencyProfile" : "agencyWorkerProfile",record);
    }
    return;
  }
  if (cmd==="quickAgency") {
    const day=readDay("quickDay");
    if (validDay(day) && closePanel()) agencyForm({day});
    return;
  }
  if (b.dataset.deleteagency) {
    const booking=agencyBookings().find(x=>x.id===b.dataset.deleteagency);
    if (booking && closePanel()) confirmAgencyDeletion(booking);
    return;
  }
  if (b.dataset.agencyedit || b.dataset.agencynew) {
    const seed=b.dataset.agencyedit ? agencyBookings().find(x=>x.id===b.dataset.agencyedit) : JSON.parse(b.dataset.agencynew);
    if (seed && closePanel()) agencyForm(seed);
    return;
  }
  if (cmd === "close") {
    dismissPanel();
    return;
  }
  if (b.dataset.coverBand && closePanel()) {
    showCoverBreakdown(b.dataset.coverBand, Number(b.dataset.coverIndex));
    return;
  }
  if (cmd === "recoverSaved") {
    try {
      await reload();
      closePanel(true);
      render(true);
      rememberDecision(null);
      toast("Saved rota loaded");
    } catch {
      toast("Could not load the rota. Try again.");
    }
    return;
  }
  if (cmd === "save") {
    await save();
    return;
  }
  if (cmd?.startsWith("lockedPay") && closePanel()) {
    const period=payrollPeriods(data.ledger).findLast(p=>p.weeks===Number(cmd.slice("lockedPay".length)));
    if (period) { handoverChoice=period.weeks+"/"+period.version; tab="payroll"; render(); }
    return;
  }
  if (cmd === "teamLeave") {
    teamLeave();
    return;
  }
  if (cmd === "add") {
    quickShift();
    return;
  }
  if (b.dataset.edit) {
    const a = data.shifts.find((x) => x.id === b.dataset.edit);
    if (a) editor(a,b.dataset.dutyday==null ? undefined : Number(b.dataset.dutyday));
    return;
  }
  if (b.dataset.new) {
    const [p, d] = b.dataset.new.split(",");
    quickShift(p, Number(d));
    return;
  }
  if (b.dataset.day !== undefined) {
    dayPanel(Number(b.dataset.day));
    return;
  }
  if (b.dataset.session) {
    sessionPanel(b.dataset.session);
    return;
  }
  if (b.dataset.gap !== undefined) {
    const coverage=weekCoverage(b.dataset.gapweek===undefined ? week : Number(b.dataset.gapweek));
    let gap=coverage.gaps.find(g=>JSON.stringify(g)===b.dataset.gap);
    if (!gap) { toast("This staffing gap has changed. Reopen Staffing checks for current cover."); return; }
    if (b.dataset.gapday !== undefined && gap) gap = gapOnDay(gap,Number(b.dataset.gapday));
    if (!gap || !closePanel()) return;
    const context=esc(gapName(gap)+" · "+short(gap.day)+" · "+gapTime(gap));
    const lock=gapPayrollLock(gap);
    if (lock) {
      panel("Staffing gap",context,lockBanner(lock)+'<div class="cover-breakdown">'+countedCover(gap,coverage.details)+'</div>');
      return;
    }
    const kinds=activeShiftKinds(data.ledger,gap.day);
    const kind=[gap.band,"Custom",...kinds.filter(id=>id.startsWith("shift-")),...kinds].find(id=>kinds.includes(id));
    const agencySeed={day:gap.day,role:gap.role ?? gap.roles[0],female:gap.check==="female",kind,
      parts:gap.band==="Daily" ? [[480,960]] : [[gap.start,gap.end%1440]]};
    const requested=agencyRequestsForGap(data,gap);
    if (requested.length && !b.dataset.staffonly) {
      if (requested.length===1) agencyForm(requested[0]);
      else panel("Agency requests",context,'<div class="agency-requests">'+requested.map(b=>
        '<button class="btn agency-request" data-agencyedit="'+esc(b.id)+'">'+I("people")+'<span><strong>'+esc(b.agency)+
        '</strong><small>'+esc((b.name || "Name pending")+" · "+roleText(b.role))+
        '</small><small>'+esc(shiftLabel(b.kind,b.day)+" · "+cardTime(ranges(b),b.day))+
        '</small></span>'+I("right")+'</button>').join("")+'</div>');
      drawer.querySelector(".drawer-main").insertAdjacentHTML("beforeend",
        '<div class="agency-alternatives">'+command("Book another agency worker","agencynew",JSON.stringify(agencySeed),"plus")+'<button class="btn" data-staffonly="true" data-gap="'+
        esc(b.dataset.gap)+'" data-gapweek="'+coverage.week+'"'+(b.dataset.gapday!==undefined ? ' data-gapday="'+gap.day+'"' : '')+'>'+I("people")+'Choose staff cover instead</button></div>');
      return;
    }
    if (!kind) return noShiftTypes();
    if (kind==="Split") { quickShift(undefined,gap.day); return; }
    const offerAgency=()=>drawer.querySelector(".drawer-main").insertAdjacentHTML("afterbegin",
      command("Book agency cover","agencynew",JSON.stringify(agencySeed),"people"));
    if (gap.band==="Daily") {
      const counted=coverage.details.find(s=>s.band==="Daily" && s.day===gap.day && s.role===gap.role)?.counted ?? [];
      const candidates=activeStaff().filter(p=>p.eligible && !counted.includes(p.id) &&
        matchesStaffingGap(data,gap,p.id,roleOn(data,p,gap.day)));
      if (candidates.length) newShift(candidates[0].id,gap.day,{kind,parts:[[480,960]],credit:480},candidates);
      else panel("Add shift",context,"<p>No additional eligible staff member has this role.</p>");
      offerAgency();
      return;
    }
    const parts = [[gap.start,gap.end % 1440]];
    const patch = {kind, parts, credit:shiftCredit(parts)};
    const training = floorTraining(data);
    const available = activeStaff().filter(p => {
      const role = roleOn(data,p,gap.day);
      if (!matchesStaffingGap(data,gap,p.id,role)) return false;
      const shift = {...patch,day:gap.day,person:p.id,status:"Confirmed"};
      if (training.some(t => t.people.includes(p.id) && ranges(shift).some(r =>
        overlaps(r,[t.day*1440+t.start,t.day*1440+t.end])))) return false;
      try { validate(data,shift); return true; } catch { return false; }
    });
    if (available.length) newShift(available[0].id,gap.day,patch,available);
    else panel("Add shift",context,"<p>No available staff member meets this target for the full interval.</p>");
    offerAgency();
    return;
  }
  if (b.dataset.group !== undefined) {
    const r = b.dataset.group;
    if (collapsed.has(r)) collapsed.delete(r);
    else collapsed.add(r);
    render(true);
    document.querySelector('[data-group="' + CSS.escape(r) + '"]')?.focus({preventScroll:true});
    return;
  }
  if (cmd === "publish" && closePanel()) { openPublish(); return; }
  if (cmd === "shiftTypes" && closePanel()) { manageShiftTypes(); return; }
  if (cmd === "newShiftType" && closePanel()) { shiftTypeForm(); return; }
  if (cmd === "shiftSettings") { if (closePanel()) shiftSettings(); return; }
  if (cmd === "overviewRoles" && closePanel()) { overviewRoleSettings(); return; }
  if (cmd === "rules") {
    rulePanel(b.dataset.targetDay === undefined ? undefined : Number(b.dataset.targetDay), b.dataset.targetBand);
    return;
  }
  if (
    [
      "prev",
      "next",
      "rota",
      "overview",
      "checks",
      "staff",
      "training",
      "leave",
      "payroll",
    ].includes(cmd)
  ) {
    if (!closePanel()) return;
    if (cmd === "next" || cmd === "prev") {
      week += cmd === "next" ? 1 : -1;
      weekMemo = null;
    } else {
      if (cmd==="payroll" && payrollReturn) { returnToPayroll(); return; }
      payrollReturn=null;
      tab = cmd;
      if (cmd === "training" && b.classList.contains("metric")) {
        trainingScope = "week";
        trainingStatus = "all";
        trainingPerson = "";
        bookingSearch.training = "";
      }
    }
    gridScroll = [0, 0];
    renderNavigatedWeek();
    if (cmd === "next" || cmd === "prev") $("#" + cmd).focus({preventScroll:true});
    else $(".tabs .active")?.focus({preventScroll:true});
    return;
  }
});
main.addEventListener("click", event => {
  const reset = event.target.closest("[data-clear-search]");
  if (!reset) return;
  const input = document.getElementById(reset.dataset.clearSearch);
  if (tab==="rota") {
    role="";
    $("#role").value="";
  }
  input.value="";
  input.dispatchEvent(new Event("input",{bubbles:true}));
  input.focus();
});
document.addEventListener("input", (ev) => {
  if (ev.target.id==="agencySearch" || ev.target.id==="includeArchivedAgencies") {
    agencySearch=$("#agencySearch").value;
    includeArchivedAgencies=$("#includeArchivedAgencies").checked;
    $("#agencyDirectoryRows").innerHTML=agencyDirectoryRows();
    return;
  }
  if (ev.target.id === "search") {
    if (tab === "staff") {
      staffSearch = ev.target.value;
      $("#staffRows").innerHTML = staffRows();
    } else if (tab === "rota") {
      query = ev.target.value;
      content();
      rememberGrid();
    }
    return;
  }
  if (
    active === "edit" &&
    drawer.contains(ev.target) &&
    ev.target.id !== "kind"
  ) {
    sync();
    if (ev.target.id !== "shiftNote") impact();
  }
});
document.addEventListener("change", (ev) => {
  if (ev.target.id === "overviewDay") {
    overviewDay=ev.target.value;
    content();
    $("#overviewDay").focus({preventScroll:true});
    return;
  }
  if (ev.target.id === "staffArchiveFilter") {
    showArchived = ev.target.checked;
    $("#staffRows").innerHTML = staffRows();
    return;
  }
  if (["trainingScope","trainingStaff","trainingStatus"].includes(ev.target.id)) {
    if (ev.target.id === "trainingScope") trainingScope = ev.target.value;
    else if (ev.target.id === "trainingStatus") trainingStatus = ev.target.value;
    else { trainingPerson = ev.target.value; bookingSearch.training = ""; }
    content(); $("#"+ev.target.id)?.focus(); return;
  }
  if (["leaveScope","leaveStaff","leaveTypeFilter"].includes(ev.target.id)) {
    if (ev.target.id === "leaveScope") leaveScope = ev.target.value;
    else if (ev.target.id === "leaveTypeFilter") leaveTypeFilter = ev.target.value;
    else { leaveStaff = ev.target.value; bookingSearch.leave = ""; }
    content();
    $("#" + ev.target.id)?.focus();
    return;
  }
  if (ev.target.id === "jumpWeek") {
    const chosen = weekOfDay(readDay("jumpWeek"));
    if (!validWeek(chosen) || !closePanel()) {
      ev.target.value = isoDay(week * 7);
      return;
    }
    week = chosen;
    weekMemo = null;
    gridScroll = [0, 0];
    renderNavigatedWeek();
    $("#jumpWeek").focus({preventScroll:true});
    return;
  }
  if (ev.target.id === "role") {
    role = ev.target.value;
    content();
    rememberGrid();
    return;
  }
  if (active==="edit" && ev.target.id==="when") {
    refreshBookingTypes($("#kind"),readDay("when"),data.shifts.find(s=>s.id===draft.id));
    sync(); impact();
    refreshPickerRoles($("#who"),readDay("when"),data.shifts.find(s=>s.id===draft.id));
  }
  if (active === "edit" && ev.target.id === "kind") {
    const k = ev.target.value;
    sync();
    const [s, e] = shiftTemplates(data,draft.day)[k];
    Object.assign(draft, {
      parts:
        k === "Split"
          ? [
              [s, e],
              [960, 1080],
            ]
          : [[s, e]],
    });
    draft.credit = shiftCredit(draft.parts);
    editorForm(false);
    $("#kind").focus();
  }
});
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && !e.defaultPrevented && !drawer.hidden && !document.querySelector("dialog[open]") &&
      !(CSS.supports("selector(:popover-open)") && document.querySelector(":popover-open"))) {
    e.preventDefault();
    dismissPanel();
  }
  if (e.target.closest("[data-directory-section]")) {
    const keys = ["ArrowLeft", "ArrowRight", "Home", "End"];
    if (!keys.includes(e.key)) return;
    const next = e.key === "Home" ? "members" : e.key === "End" ? "agencies" :
      directorySection === "members" ? "agencies" : "members";
    e.preventDefault();
    switchDirectorySection(next);
  }
});
async function start() {
  try {
    const session = await api("me");
    if (session.access !== "Manager" || session.temporary) {
      window.MaryAccess.go("/");
      return;
    }
    signedIn = session;
    window.MaryAccess.monitor(session);
    await reload();
    const path = window.MaryAccess.path();
    restoreDirectorySection(path);
    tab = window.MaryAccess.managerTabs[path] || "rota";
    const routeWeek = new URLSearchParams(
      window.MaryAccess.sim ? window.MARY_SIM.search() : location.search,
    ).get("week");
    week = weekFromQuery(routeWeek);
    try {
      const view = JSON.parse(sessionStorage.getItem("mh-grid-rowan-rota-v3"));
      if (
        view?.actor === session.username && validWeek(view.week) &&
        (!routeWeek || Number(routeWeek) === view.week)
      ) {
        week = view.week;
        query = view.query || "";
        role = view.role;
        gridScroll = view.scroll;
      }
    } catch {}
    const priorReport=(window.MaryAccess.sim ? parent.history : history).state?.signedReport;
    const restoreReport=priorReport?.actor===signedIn.username &&
      (window.MaryAccess.sim || new URL(location.href).searchParams.get("handover")===priorReport.version);
    if (restoreReport && payrollPeriods(data.ledger).some(p=>p.weeks+"/"+p.version===priorReport.version)) {
      tab="payroll";
      week=priorReport.week;
      selectedPerson=priorReport.person;
      handoverChoice=priorReport.version;
    }
    render();
    try { await showRecoveredDecision(); }
    catch { toast("Could not check the previous save. Refresh to check again."); }
    if (location.hash === "#editor") {
      const id = affected(data, gaps()[0] || {},weekCoverage().details)[0];
      if (id) editor(data.shifts.find((a) => a.id === id));
    }
  } catch (e) {
    main.textContent = "The local rota could not open. " + e.message;
  }
}

let periodWeeks = 5,
  selectedPerson = "",
  pendingDecision = null, retryDecision=null;
const decisionKey="mh-test-decision-receipt";
function savedMessage(receipt) {
  if (receipt?.type==="withdrawAgreementOverride")
    return receipt.shiftRemoved ? "Override withdrawn and shift removed" : "Override withdrawn. Shift kept.";
  return receipt?.type==="publish" ? "Week published · version "+receipt.version :
    receipt?.type==="deleteAgencyBooking" ? "Agency booking deleted" :
    receipt?.type==="deleteAgreement" ? "Agreement deleted" :
    receipt?.type==="session" ? "Training session saved · "+receipt.session : "Changes saved";
}
function rememberDecision(operation,person) {
  try {
    if (operation) sessionStorage.setItem(decisionKey,JSON.stringify({actor:signedIn.username,operation,person}));
    else sessionStorage.removeItem(decisionKey);
  } catch {}
}
async function showRecoveredDecision() {
  let marker;
  try { marker=JSON.parse(sessionStorage.getItem(decisionKey)); } catch {}
  if (marker?.actor!==signedIn.username) return;
  const {receipt}=await api("decision-status",{operation:marker.operation});
  if (receipt?.type==="close" && receipt.version) {
    await reload();
    selectedPerson=marker.person || "";
    handoverChoice=receipt.weeks+"/"+receipt.version;
    tab="payroll";
    render();
  }
  rememberDecision(null);
  panel(receipt ? esc(savedMessage(receipt)) : "Previous save was not recorded","Save status",
    receipt ? "<p>Your previous save completed.</p>" : "<p>Reopen the form to submit your change.</p>",
    button("Close", "close", "x", "btn primary"));
}
const numHours = (label, id, n) =>
  field(label, id, n, "number", 'min="0" step="any"');
const enteredMinutes = (id) =>
  $("#" + id).value === "" ? NaN : quarter(wholeMinutesFromHours($("#" + id).valueAsNumber));
function showDecisionLock(period) {
  const error = $("#decisionError");
  const button = drawer.querySelector('[data-action="commitDecision"]');
  if (period) {
    const action = period.missingReport ? "Restore the missing signed handover first." : "Unlock it in Payroll first.";
    error.textContent = "Payroll is locked for "+periodLabel(period.start??0,period.weeks)+". "+action;
    error.dataset.locked = "yes";
    button.disabled = true;
  } else if (error.dataset.locked) {
    delete error.dataset.locked;
    error.textContent = "";
    button.disabled = false;
  }
}
function watchBookingLock(getPeriod) {
  const form = drawer.querySelector(".drawer-main");
  const check = () => showDecisionLock(getPeriod());
  form.addEventListener("change",check);
  form.addEventListener("input",check);
  check();
}
function decisionNotice(icon, message, destructive = false) {
  return '<div class="decision-notice'+(destructive ? ' destructive' : '')+'">'+I(icon)+'<p>'+esc(message)+'</p></div>';
}
function decisionActions(label, icon, style = "btn primary", dismiss = "Cancel") {
  return button(dismiss, "close", "x") + button(label, "commitDecision", icon, style);
}

let refreshAttendanceLock;
function decisionForm(title, context, body, collect, footer) {
  refreshAttendanceLock=null;
  retryDecision=null;
  pendingDecision = collect;
  panel(
    title,
    context,
    body + '<div class="err" id="decisionError" role="alert"></div>',
    footer ?? decisionActions("Save", "check"),
  );
}
function openPublish() {
  const gapCount = gaps().length;
  const history = publicationList();
  decisionForm(
    "Publish week",
    weekTitle(),
    decisionNotice("publish","Staff will see this version of the rota. Publish again to share later changes.")+
      '<p class="badge-line">'+countLabel(gapCount,"staffing gap","staffing gaps")+'</p>'+
      issueConflicts(data,week).map(agreementWarning).join("")+
      field(gapCount ? "Reason for publishing with gaps (required)" : "Publication note (optional)","pubReason","","text",gapCount ? "required" : "")+
      (history ? '<section class="window-group publication-history"><h3 class="window-group-head">'+I("history")+
        'Published versions</h3>'+history+'</section>' : ""),
    () => ({type:"publish",week,reason:$("#pubReason").value}),
    decisionActions("Publish week","publish"),
  );
}
function publicationList() {
  return data.ledger.publications
    .filter((p) => p.week === week)
    .slice()
    .reverse()
    .map(
      (p) =>
        "<details><summary>Published v" +
        p.version +
        " · " +
        esc(p.actor) +
        " · " +
        esc(p.stamp.slice(0, 16).replace("T", " ")) +
        " UTC</summary><p>" +
        countLabel(p.gaps.length,"gap","gaps") + " at publication" +
        (p.reason ? " · "+esc(p.reason) : "") +
        "</p>" +
        p.gaps.concat(p.dailyMet ?? [])
          .map(
            (g) =>
              "<p>" +
              esc(g.check === "female" ? "Female staff" : roleTitle(p.roleLabels?.find((r) => r.id === g.role)?.name ?? g.role, g.role)) +
              " · " +
              short(g.day) +
              " " +
              esc(gapTime(g,false,p)) +
              " · " +
              g.have +
              " of " +
              g.need +
              "</p>",
          )
          .join("") +
        "</details>",
    )
    .join("");
}
// Reload effective defaults on a date change, carrying each explicitly edited field
// by its stable identity. Checkboxes are independent decisions about each role.
function retainDatedEdits(dateId, edits, render) {
  const date=$("#"+dateId);
  for (const input of drawer.querySelectorAll(".drawer-main input, .drawer-main select")) {
    if (input===date || input.id==="targetBand") continue;
    const checkbox=input.type==="checkbox";
    const key=input.dataset.setting ?? (checkbox ? input.name+":"+input.value : input.id);
    const property=checkbox ? "checked" : "value";
    if (edits.has(key)) input[property]=edits.get(key);
    const remember=()=>edits.set(key,input[property]);
    input.addEventListener("input",remember);
    input.addEventListener("change",remember);
  }
  date.onchange=()=>{ if (date.value) render(readDay(dateId),edits); };
}
function settingsTimeline(title, events, today, {compact=false, onlyChanges=false, earlierLabel=""}={}) {
  const earlier = events.filter(e=>e.day<today-recentSettingDays);
  const recent = events.filter(e=>e.day>=today-recentSettingDays && e.day<today);
  const current = events.find(e=>e.day===today);
  const future = events.filter(e=>e.day>today);
  const hasChanges = recent.length || future.length || current.lines.some(line=>line.before !== undefined);
  if (onlyChanges && !events.some(e=>e.day>=today-recentSettingDays && e.lines.some(line=>line.before!==undefined))) return "";
  const date = day => dateLabel(day,{day:"numeric",month:"short",year:"numeric"});
  function eventList(entries) {
    return '<ol class="settings-events">'+entries.map(({day,lines})=>{
      const status = day===today ? "Today" : day===future[0]?.day ? "Next change" : "";
      return '<li'+(day===today ? ' class="settings-current"' : '')+'><div class="settings-event-date">'+
        '<time datetime="'+isoDay(day)+'">'+date(day)+'</time>'+(status ? '<span>'+status+'</span>' : '')+'</div>'+
        lines.map(({label,before,value})=>'<div class="settings-event-value">'+(label ? '<strong>'+esc(label)+'</strong> ' : '')+
          (before!==undefined ? esc(before)+' <span aria-hidden="true">→</span><span class="visually-hidden"> to </span> ' : '')+
          esc(value)+'</div>').join("")+'</li>';
    }).join("")+'</ol>';
  }
  function more(label, entries) {
    return entries.length ? '<details class="settings-more"><summary>'+esc(label)+'</summary>'+eventList(entries)+'</details>' : "";
  }
  let preview = "No upcoming changes";
  if (future.length) {
    const next = future[0];
    preview = compact ? date(next.day)+" · "+esc(next.lines[0].compactValue ?? next.lines[0].value) : "Next change · "+date(next.day);
  }
  return '<details class="settings-timeline"'+(!compact && hasChanges ? ' open' : '')+'>'+
    '<summary>'+I("history")+'<span><strong>'+title+'</strong><small>'+
    preview+'</small></span>'+I("down")+'</summary>'+
    '<div class="settings-timeline-body">'+(earlierLabel ? more(earlierLabel,earlier) : "")+
    more("Past "+recentSettingDays+" days ("+recent.length+")",recent)+eventList([current,...future.slice(0,1)])+
    more("Later changes ("+(future.length-1)+")",future.slice(1))+'</div></details>';
}
function manageShiftTypes() {
  const today = londonDay();
  const values = shiftTemplates(data,today);
  function shiftRow(id) {
    const caption = id === "Split" ? "Two work intervals" : id === "Custom" ? "Individual shift times" :
      shiftTimeRange(values[id]);
    const retirement = data.ledger.shiftTypes?.[id]?.retiredFrom;
    const retires = retirement == null ? "" : "<small>Retires "+long(retirement)+"</small>";
    const name = esc(shiftLabel(id,today));
    const actions = isFixedShiftKind(id) ? '<span class="shift-type-fixed">'+I("lock")+'Fixed</span>' :
      '<div class="shift-type-actions"><button class="btn" data-editshifttype="'+esc(id)+'" aria-label="Rename '+name+'">'+
      I("pencil")+'Rename</button><button class="btn" data-deleteshifttype="'+esc(id)+'" aria-label="Retire '+name+'">'+
      I("archive")+'Retire</button></div>';
    return '<li><span class="shift-type-icon">'+I(styleOf(id)[1])+'</span><div><strong>'+name+
      '</strong><small>'+caption+'</small>'+retires+'</div>'+actions+
      (isFixedShiftKind(id) ? "" : settingsTimeline("Name timeline",shiftNameTimeline(data.ledger,id,today),today,{compact:true,onlyChanges:true}))+'</li>';
  }
  const kinds = activeShiftKinds(data.ledger,today);
  const sections = [false,true].map(fixed => {
    const rows = kinds.filter(id=>isFixedShiftKind(id)===fixed).map(shiftRow);
    return rows.length ? '<section class="window-group shift-type-section"><h3 class="window-group-head">'+(fixed ? "Locked shift types" : "Named shift types")+
      '</h3><ul class="shift-type-list">'+rows.join("")+'</ul></section>' : "";
  });
  panel("Shift types","Rota planning",sections.join(""),
    button("Create shift type","newShiftType","plus","btn primary"));
}
function confirmShiftTypeDeletion(id) {
  const name=shiftLabel(id,londonDay());
  const day = data.ledger.shiftTypes?.[id]?.retiredFrom ?? londonDay();
  decisionForm("Retire "+esc(name)+"?", "Shift types",
    dateField("Retire from","retireFrom",day)+
    decisionNotice("archive","From this date, the type is hidden from new bookings and Shift Staffing Targets. Earlier targets and all existing bookings are kept."),
    ()=>({type:"deleteShiftType",id,day:readDay("retireFrom")}),decisionActions("Retire shift type","archive","btn danger"));
}
function shiftTypeForm(id) {
  const creating = id == null, today = londonDay();
  decisionForm(creating ? "Create shift type" : "Rename shift", "Rota planning",
    (creating ? "" : dateField("Effective from","nameFrom",today))+
    field("Shift name","typeName",creating ? "" : shiftLabel(id,today),"text",'required maxlength="40"')+
    (creating ? '<fieldset><legend>Usual hours</legend><div class="pair">'+
      field("Start","typeStart","","time","required")+field("Finish","typeEnd","","time","required")+
      '</div></fieldset><p class="sub">For example, a shift entered as 22:00–07:00 finishes at 07:00 the next morning.</p>' :
      '<p class="sub">The shift’s start date determines its name, including overnight shifts. Republish a week to update the staff planner.</p>'+
      settingsTimeline("Name timeline",shiftNameTimeline(data.ledger,id,today),today,{earlierLabel:"Earlier name changes"})),
    () => ({type:"shiftType",id,name:$("#typeName").value,
      ...(creating ? {times:[minutes($("#typeStart").value),minutes($("#typeEnd").value)]} : {day:readDay("nameFrom")})}),
    decisionActions(creating ? "Create shift type" : "Save name",creating ? "plus" : "check"));
  if (!creating) $("#nameFrom").onchange = () => {
    const name = $("#typeName"), day = readDay("nameFrom");
    if (!validDay(day)) return;
    const edited = name.value !== name.defaultValue;
    name.defaultValue = shiftLabel(id,day);
    if (!edited) name.value = name.defaultValue;
  };
  $("#typeName").focus();
}
function settingsDate() {
  const today = londonDay();
  return week === weekOfDay(today) ? today : week*7;
}
function shiftSettings(day = settingsDate(), edits = new Map()) {
  const today = londonDay();
  const values = shiftTemplates(data,day);
  const kinds = activeShiftKinds(data.ledger,day).filter(id=>!isFixedShiftKind(id));
  const timelines = shiftTimeTimelines(data,kinds,today);
  decisionForm("Shift times", "Settings",
    dateField("Effective from","settingsDay",day) +
    kinds.map((k,i) => '<fieldset><legend>'+esc(shiftLabel(k,day))+'</legend><div class="pair">' +
      field("Start","setStart"+i,clock(values[k][0]),"time",'data-setting="start:'+esc(k)+'"') +
      field("Finish","setEnd"+i,clock(values[k][1]),"time",'data-setting="end:'+esc(k)+'"') + '</div>'+
      settingsTimeline("Shift times timeline",timelines.get(k),today,{compact:true,earlierLabel:"Earlier time changes"})+'</fieldset>').join("") +
    '<p class="sub">New shifts use these times from the selected date. Existing shifts keep their booked times.</p>',
    () => ({type:"shiftTimes", day:readDay("settingsDay"),times:Object.fromEntries(kinds.map((k,i) =>
      [k,[minutes($("#setStart"+i).value), minutes($("#setEnd"+i).value)]]))}));
  retainDatedEdits("settingsDay",edits,shiftSettings);
}
function weekendSettings(day=week*7+4, edits=new Map()) {
  const today = londonDay();
  decisionForm("Friday "+esc(shiftLabel("Long day",day))+" weekend hours","Settings",dateField("Effective from","premiumDay",day)+
    numHours("Weekend hours for a full Friday "+esc(shiftLabel("Long day",day)),"premiumHours",hours(fridayLongMinutes(data,day)))+
    '<p class="sub">These hours run back from the scheduled '+esc(shiftLabel("Long day",day))+' finish. Only time worked in that portion earns weekend hours.</p>'+
    settingsTimeline("Weekend hours timeline",weekendHoursTimeline(data,today),today,{compact:true,earlierLabel:"Earlier weekend hours"}),
    ()=>({type:"fridayLong",day:readDay("premiumDay"),minutes:enteredMinutes("premiumHours")}));
  retainDatedEdits("premiumDay",edits,weekendSettings);
}
let targetDrafts=new Map();
function targetForm(day = settingsDate(), band) {
  const today = londonDay();
  const bands = targetBands(data.ledger,day);
  const options = bands.map(id=>[id,id==="Daily" ? "Daily cover" : shiftChoiceLabel(id,day)]);
  const date = dateField("From date","targetDay",day);
  if (band && !bands.includes(band)) {
    decisionForm("Shift Staffing Targets","Effective date",
      date+select("Shift or daily cover","targetBand",[["","Choose a shift"],...options],"")+
      '<p class="sub">'+esc(shiftLabel(band,day))+' is retired on this date. Choose an earlier date to view its targets.</p>',
      null,button("Close","close","x"));
    $("#targetDay").onchange = () => { if ($("#targetDay").value) targetForm(readDay("targetDay"),band); };
    return;
  }
  band ||= bands[0];
  const edits=targetDrafts.get(band)?.edits ?? new Map();
  targetDrafts.set(band,{day,edits});
  const female = femaleTargetFor(data,day,band);
  const list = roleList(data).filter(
    (r) => !r.archived || female.roles.includes(r.id) || targetFor(data, day, band, r.id) > 0 ||
      edits.has("need:"+r.id) || edits.has("femaleRoles:"+r.id),
  );
  function targetField(label, id, role, value, attr="") {
    const next = nextStaffingTargetDay(data,day,band,role);
    const attrs = 'min="0" max="100" step="1" '+attr;
    if (next === undefined) return field(label,id,value,"number",attrs);
    const nextRule = role === null ? femaleTargetFor(data,next,band) : null;
    const need = nextRule ? nextRule.minimum : targetFor(data,next,band,role);
    const then = need ? need+(nextRule ? ' · '+nextRule.roles.map(id=>esc(roleText(id))).join(", ") : '') : 'Off (0)';
    return field(label,id,value,"number",attrs+' aria-describedby="'+id+'Next"')+
      '<p class="sub target-next" id="'+id+'Next">From '+dateLabel(next,{weekday:"short",day:"numeric",month:"short",year:"numeric"})+' · '+then+'</p>';
  }
  decisionForm(
    "Shift Staffing Targets",
    "Effective date",
    date+select("Shift or daily cover","targetBand",options,band) +
      '<p class="sub">Targets apply every day from this date until the target changes or the shift type retires. Zero switches a target off.</p>'+
      settingsTimeline("Target timeline",shiftTargetTimeline(data,band,today),today)+
      (band === "Daily" ? "" : '<fieldset><legend>Female staffing</legend>' +
        targetField("Minimum female staff","femaleMinimum",null,female.minimum) +
        '<p class="sub">Each available person whose profile records Female counts once across the selected roles.</p>' +
        '<fieldset><legend>Roles that count</legend>' +
        ticks("femaleRoles",list.map(r => [r.id,r.name + (r.archived ? " · Archived" : "")]),female.roles) + '</fieldset></fieldset>') +
      '<fieldset class="role-target-list"><legend>Role targets</legend>' +
      list
        .map((r, i) =>
          targetField(
            '<span class="target-identity"><span class="arrangement-icon">'+I(r.icon)+'</span><span>'+
              esc(r.name)+(r.archived ? " · Archived" : "")+'</span></span>',
            "need" + i, r.id,
            targetFor(data, day, band, r.id),
            'data-setting="need:'+esc(r.id)+'"',
          ),
        )
        .join("") +
      '</fieldset>'+(band === "Daily" ? '<p class="sub">Daily cover counts distinct people with confirmed working time.</p>' : ''),
    () => {
      if (!edits.size) throw Error("Change a shift staffing target before saving.");
      return {
        type: "target",
        day:readDay("targetDay"),
        band,
        ...([...edits.keys()].some(key=>key==="femaleMinimum" || key.startsWith("femaleRoles:"))
          ? {female:{minimum:$("#femaleMinimum").valueAsNumber,roles:tickValues("femaleRoles")}} : {}),
        counts: Object.fromEntries(
          list.flatMap((r,i)=>edits.has("need:"+r.id) ? [[r.id,$("#need"+i).valueAsNumber]] : []),
        ),
      };
    }, decisionActions("Save "+(band === "Daily" ? "daily cover" : esc(shiftLabel(band,day)))+" targets","check"),
  );
  retainDatedEdits("targetDay",edits,next=>targetForm(next,band));
}
const payLabel = (category) =>
  category === "Care worked" ? "Shift hours worked" : category;
function entrySummary(record) {
  if (!record) return "Withdrawn";
  if (record.sickMinutes!=null) return "Sick leave · "+sicknessPeriodLabel(record,true);
  if (record.rows && record.week != null)
    return esc(record.category)+" · "+periodLabel(record.week,record.week+1)+" · "+hours(record.weekMinutes)+" h";
  if (record.rows)
    return (
      esc(record.category) +
      " · " +
      record.rows
        .map((r) => short(r.day) + " " + hours(quarter(r.leave)) + " h")
        .join(", ")
    );
  if (record.attended != null) {
    const event=attendanceEvent(null,record);
    return attendanceSummary(event || record.attendedInterval
      ? attendanceFacts(event ?? {day:record.day},record)
      : {minutes:record.attended, paidMinutes:paidTrainingMinutes(record), recordedOnly:true});
  }
  return (
    esc(record.category || shiftLabel(record.kind,record.day)) +
    " · " +
    hours(record.minutes ?? record.credit ?? 0) +
    " h" +
    (record.absence
      ? " · " +
        esc(record.absence.category) +
        " " +
        hours(record.absence.minutes) +
        " h"
      : "")
  );
}
let handoverChoice = "open", payStart = null;
let agencySearch="", includeArchivedAgencies=false;
function agencyDirectoryLink() {
  return '<button class="btn" data-access="/agencies?week='+week+'">'+I("people")+'Agencies</button>';
}
function agencyContactLinks(agency) {
  const email=agency.email && '<a href="mailto:'+esc(encodeURIComponent(agency.email).replace(/%40/g,"@"))+'">'+I("mail")+esc(agency.email)+'</a>';
  const number=(agency.phone ?? "").replace(/[\s().-]/g,"");
  const phone=agency.phone && (/^\+?\d+$/.test(number) ? '<a href="tel:'+number+'">'+I("phone")+esc(agency.phone)+'</a>' :
    '<span>'+I("phone")+esc(agency.phone)+'</span>');
  return email || phone ? '<div class="agency-contacts">'+(email || "")+(phone || "")+'</div>' : "";
}
const directoryArchiveBadge = '<span class="directory-archived">'+I("archive")+'Archived</span>';
function directoryEditButton(kind,id) {
  const attr = {agency:"agencyprofile", worker:"agencyworkerprofile", profile:"profile"}[kind];
  return '<button type="button" class="btn" data-'+attr+'="'+esc(id)+'" aria-label="Edit '+kind+'">'+
    I("pencil")+'<span>Edit<span class="directory-edit-noun"> '+kind+'</span></span></button>';
}
function directoryGroup({name, icon, archived=false, details="", label, count, action="", body}) {
  return '<section class="directory-group" aria-label="'+esc(name)+'"><header class="directory-identity">'+
    '<div class="directory-name"><span class="directory-mark">'+I(icon)+'</span><h2>'+esc(name)+'</h2>'+
    (archived ? directoryArchiveBadge : '')+'</div>'+details+'</header>'+
    '<div class="directory-team"><div class="directory-team-heading"><h3>'+label+' <span class="rolecount">'+esc(count)+
    '</span></h3>'+action+'</div>'+body+'</div></section>';
}
function directoryPerson(name, label, archived, detail="") {
  return '<div class="directory-person"><span aria-hidden="true" class="initials">'+esc(initials(name).slice(0,2))+
    '</span><span>'+esc(label)+(detail ? '<small>'+esc(detail)+'</small>' : '')+'</span>'+
    (archived ? directoryArchiveBadge : '')+'</div>';
}
function directoryCount(shown, total) {
  return shown === total ? total : shown+" of "+total;
}
function agencyDirectoryRows() {
  const dir=readAgencyDirectory(data.ledger), matches=staffSearchMatcher(agencySearch);
  const teams=new Map(dir.agencies.map(a=>[a.id,[]]));
  for (const worker of dir.workers) {
    if (includeArchivedAgencies || !worker.archived) teams.get(worker.agencyId)?.push(worker);
  }
  const rows=sortedDirectoryNames(dir.agencies).map(a=>{
    if (a.archived && !includeArchivedAgencies) return "";
    const team=teams.get(a.id);
    const workers=team.filter(w=>matches(a.name+" "+w.name)).sort(comparePlannerStaff);
    if (!matches(a.name) && !workers.length) return "";
    const labels=agencyWorkerLabels(team);
    return directoryGroup({
      name:a.name, icon:"building", archived:a.archived, details:agencyContactLinks(a)+directoryEditButton("agency",a.id),
      label:"Workers", count:directoryCount(workers.length,team.length),
      action:a.archived ? "" : command("Add worker","agencyworkernew",a.id,"plus"),
      body:workers.length ? '<ul>'+workers.map(w=>'<li>'+directoryPerson(w.name,labels.get(w.id),w.archived)+
        directoryEditButton("worker",w.id)+'</li>').join("")+'</ul>' : '<p class="agency-no-workers">No workers listed.</p>'
    });
  }).join("");
  if (rows) return rows;
  const filtered=agencySearch.trim();
  const title=filtered ? "No matches" : dir.agencies.length ? "No active agencies" : "No agencies yet";
  const hint=filtered ? "Try another agency or worker name." : dir.agencies.length ? "Select Include archived to view archived agencies." : "Choose Add agency to create your first directory entry.";
  return '<div class="directory-empty" role="status">'+I(filtered ? "search" : "building")+'<strong>'+title+'</strong><p>'+hint+'</p>'+(filtered ? '<button class="btn" data-clear-search="agencySearch">'+I("refresh")+'Clear search</button>' : '')+'</div>';
}
function directoryProfile(type,record,agencyId) {
  const isAgency=type==="agencyProfile", label=isAgency ? "agency" : "worker";
  const dir=readAgencyDirectory(data.ledger), rev=data.ledger.rev;
  const agencies=sortedDirectoryNames(dir.agencies.filter(a=>!a.archived || a.id===record?.agencyId));
  const change=(action)=>({type,id:record?.id,rev,action});
  const controls=record ? '<div class="agency-profile-actions">'+
    command(record.archived ? "Restore "+label : "Archive "+label,"agencyprofileaction",record.archived ? "restore" : "archive",record.archived ? "refresh" : "archive")+
    command("Delete "+label,"agencyprofileaction","delete","trash")+'</div>' : "";
  const parent=agencies.find(a=>a.id===(record?.agencyId ?? agencyId));
  const context=record?.name ?? parent?.name ?? "Agency directory";
  decisionForm((record ? "Edit " : "Add ")+label,esc(context),
    '<div class="agency-form agency-profile"><section class="agency-section">'+
    field(isAgency ? "Agency name" : "Worker name","profileName",record?.name,"text",'maxlength="100" required')+
    (isAgency ? "" : select("Agency","profileAgency",agencies.map(a=>[a.id,a.name+(a.archived ? " · Archived" : "")]),record?.agencyId ?? agencyId))+
    '</section><section class="agency-section agency-profile-contacts"><h3>'+I("mail")+'Contact details <small>Optional</small></h3>'+
    field("Email address","profileEmail",record?.email,"email",'maxlength="254"')+
    field("Telephone number","profilePhone",record?.phone,"tel",'maxlength="50"')+'</section>'+
    '<label class="field"><span>Notes <small>(optional)</small></span><textarea id="profileNotes" maxlength="2000" rows="3">'+esc(record?.notes)+'</textarea></label>'+controls+'</div>',
    ()=>({...change("save"),name:$("#profileName").value,email:$("#profileEmail").value,phone:$("#profilePhone").value,
      notes:$("#profileNotes").value,agencyId:$("#profileAgency")?.value}),decisionActions("Save "+label,"check"));
  for (const control of drawer.querySelectorAll("[data-agencyprofileaction]")) control.onclick=()=>{
    const action=control.dataset.agencyprofileaction;
    if (!closePanel()) return;
    const title=control.textContent.trim();
    const count=isAgency && dir.workers.filter(w=>w.agencyId===record.id).length;
    let effect;
    if (action==="delete") effect="This permanently deletes the "+label+" from the directory"+
      (count ? " together with "+countLabel(count,"linked worker","linked workers") : "")+". Existing bookings keep their recorded details.";
    else if (action==="archive") effect="This hides the "+label+(isAgency ? " and its workers" : "")+" from new booking choices. Existing bookings keep their recorded details.";
    else if (isAgency) effect="This agency and its active workers will be available for new bookings.";
    else effect=parent?.archived ? "This restores the worker’s profile. Restore their agency to make them available for new bookings." :
      "This worker will be available for new bookings with their agency.";
    const icon=action==="delete" ? "trash" : action==="archive" ? "archive" : "refresh";
    decisionForm(title+"?",esc(record.name),decisionNotice(icon,effect,action==="delete"),()=>change(action),
      decisionActions(title,icon,action==="delete" ? "btn danger" : "btn primary"));
  };
}

function settingsView() {
  const roles=roleList(data);
  const activeRoles=roles.filter(r=>!r.archived).length;
  const roleSummary=countLabel(activeRoles,"active role","active roles")+(roles.length>activeRoles ? " · "+(roles.length-activeRoles)+" archived" : "");
  const start = payStart ?? nextPayrollStart(data.ledger,week,periodWeeks);
  const item = (label, detail, icon, target) => {
    const accountLink = target.startsWith("/");
    const hintId = "settings-hint-"+(accountLink ? "accounts" : target);
    return '<button type="button" class="setting-item" '+(accountLink ? 'data-access' : 'data-action')+'="'+esc(target)+
      '" aria-label="'+esc(label)+'" aria-describedby="'+hintId+'"><span class="arrangement-icon">'+I(icon)+
      '</span><span class="arrangement-label"><strong>'+esc(label)+'</strong><small id="'+hintId+'">'+esc(detail)+'</small></span>'+I("right")+'</button>';
  };
  const group = (title, items) =>
    '<section class="settings-group"><h2>' + title + '</h2><div class="settings-items">' + items + '</div></section>';
  return '<header class="martha-page-header"><h1>Settings</h1></header><div class="settings-list">' +
    group("Rota planning",
      item("Manage shift types", "Create, rename or retire shifts.", "clock", "shiftTypes") +
      item("Edit shift times", "Default start and finish times.", "clock", "shiftSettings") +
      item("Edit Shift Staffing Targets", "Required cover by role and minimum female staffing.", "shield", "rules") +
      item("Choose overview roles", "Roles shown for each shift and daily cover.", "overview", "overviewRoles")) +
    group("Payroll",
      item("Edit payroll period", periodLabel(start,start+periodWeeks), "cal", "editPeriod") +
      item("Edit weekend hours", hours(fridayLongMinutes(data,week*7+4))+" h of weekend credit for a full Friday "+shiftLabel("Long day",week*7+4)+".", "clock", "weekendSettings")) +
    group("Staff administration",
      item("Manage roles", roleSummary, "people", "manageRoles") +
      item("Manage accounts", "Individual sign-ins and access levels.", "shield", "/accounts?week="+week)) + '</div>';
}
function displayedHandover() {
  const periods = payrollPeriods(data.ledger);
  const [start,end]=chosenPeriod();
  const openVersion=reopenedPeriod(data.ledger,end);
  const current=periods.findLast(p=>(p.start ?? 0)===start && p.weeks===end);
  const locked = periods.find(p => handoverChoice === p.weeks+"/"+p.version) ||
    (handoverChoice==="open" && !openVersion ? current : null);
  const record=locked ? locked.weeks+"/"+locked.version :
    openVersion?.start===start ? "unlocked/"+end : "open";
  return {periods,start,end,locked,openVersion,record};
}
let payrollReturn=null;
function revealShiftRow(shift) {
  const section = assignedRole(data, shift);
  if (role && role !== section) role = "";
  if (!staffSearchMatcher(query)(staffSearchText(getPerson(shift.person)))) query = "";
  collapsed.delete(section);
}
function locateOpenShift(shift) {
  const edit = main.querySelector('.rota-board [data-edit="' + CSS.escape(shift.id) + '"]');
  if (!edit) return;
  const card = edit.closest(".planner-card");
  card.classList.add("sel");
  originFocus = edit;
  drawer.classList.add("at-planner-shift");
  card.scrollIntoView({ block: "center", inline: "center", behavior: "instant" });
}
function openRecordWorkspace(target,day,person) {
  if (tab==="payroll") payrollReturn={week,selectedPerson,handoverChoice};
  if (target==="leave") { leaveStaff=person; leaveScope="week"; leaveTypeFilter=""; bookingSearch.leave=""; }
  if (target==="training") { trainingPerson=person; trainingScope="week"; trainingStatus="all"; bookingSearch.training=""; }
  tab=target;
  week=weekOfDay(day);
  weekMemo=null;
  render();
}
function returnToPayroll() {
  if (!payrollReturn || !closePanel()) return;
  ({week,selectedPerson,handoverChoice}=payrollReturn);
  payrollReturn=null;
  tab="payroll";
  weekMemo=null;
  render();
}
function paySourceButtons(entry) {
  const category=entry.absence?.category ?? entry.category;
  const plannedLeave=leaveTypes.includes(category) && category!=="Sick leave";
  const attendance=plannedLeave ? "" : command("Open on planner", "actual", entry.id, "grid");
  const leave=plannedLeave || entry.annualMinutes!=null ? command("Open in Leave", "payleave", entry.id, "cal") : "";
  return attendance+leave;
}
function payEntryActions(entry) {
  if (entry.sickBooking) return command("Open in Leave","booking",entry.sickBooking,"heart");
  if (!entry.id) return "";
  return '<div class="actions">'+(entry.creditOnly ? "" : paySourceButtons(entry))+
    '<button class="btn" data-paycredit="'+esc(entry.id)+'" data-pay-day="'+entry.day+'">' + I("clock") + 'Exceptional paid hours</button></div>';
}
function openExceptionalPay(id,day) {
  const person=selectedPerson;
  const current=workedEntries(data).get(id);
  const source=current?.person===person && current.day===day ? current : null;
  const credit=payCreditFor(data.ledger,{id,person,day}) ?? source;
  if (!credit || !closePanel()) return;
  decisionForm("Exceptional paid hours",esc(getPerson(person).name)+" · "+short(day),
    '<div class="directory-form"><section class="directory-section"><h3>'+I("clock")+'Additional pay</h3>'+
    '<p class="sub">Use this for an approved payment when the recorded shift times are correct. Exceptional hours increase total hours and are excluded from the overtime calculation. For extra time worked, update attendance on the Week planner.</p>'+
    field("Additional paid hours","extraPaid",hours(credit.extraPaid ?? 0),"number",'required min="0" max="24" step="0.25"')+
    '<p class="sub">Enter the total exceptional hours for this entry. Enter zero to remove the credit.</p>'+
    field("Approval or correction reason (required)","extraReason",credit.extraReason ?? "")+
    '<details class="pay-disclosure"><summary>Short-notice cover example</summary>'+
    '<p><strong>Approved extra payment.</strong> A worker covers 14:00–21:00 and receives an extra hour for taking the shift at short notice. Enter 1 here and give the reason “Approved short-notice cover payment”. This records 7 care hours and 1 exceptional paid hour.</p>'+
    '<p><strong>Extra time worked.</strong> If the worker stays until 22:00 for handover, open the shift on the Week planner, choose <strong>Record attendance</strong> and set the actual finish to 22:00. All 8 care hours then count towards the weekly overtime threshold.</p>'+
    '</details></section></div>',
    ()=>{
      const amount=$("#extraPaid");
      if (!amount.validity.valid) throw Error("Enter between 0 and 24 hours in quarter hours.");
      return {type:"exceptionalPay",id,person,day,extraPaid:wholeMinutesFromHours(amount.valueAsNumber),reason:$("#extraReason").value};
    });
  watchBookingLock(()=>attendanceLock(data,day,source && data.shifts.find(s=>s.id===id),{current:source}));
}
function payEntryCard(entry) {
  let label=payLabel(entry.category);
  if (entry.creditOnly) label="Exceptional paid credit";
  else if (entry.trainingUnpaid) label="Care hours after training absence";
  else if (entry.trainingSickness) label="Care hours after sickness";
  else if (entry.trainingDeduction) label="Care hours after training";
  else if (entry.assumed) label="Worked as rostered";
  const notes=[];
  if (entry.sickBooking) notes.push("Sickness without a shift · "+short(entry.day)+(entry.lastDay===entry.day ? "" : " – "+short(entry.lastDay)));
  if (entry.absence) notes.push(entry.absence.category+" "+hours(entry.absence.minutes)+" h");
  if (entry.trainingUnpaid) notes.push("Unpaid training absence "+hours(entry.trainingUnpaid)+" h");
  if (entry.annualMinutes!=null) notes.push("Annual leave "+hours(entry.annualMinutes)+" h");
  if (entry.trainingSickness) notes.push("Sick leave during training "+hours(entry.trainingSickness)+" h");
  if (entry.exceptional && !entry.creditOnly) notes.push("Exceptional paid credit "+hours(entry.exceptional)+" h");
  return '<div class="dayline pay-entry"><div class="pay-entry-heading"><div><small>'+short(entry.day)+'</small> <b>'+esc(label)+
    '</b></div> <strong>'+hours(entry.creditOnly ? entry.exceptional : entry.minutes)+' h</strong></div>'+
    (notes.length ? '<p>'+esc(notes.join(" · "))+'</p>' : '')+payEntryActions(entry)+'</div>';
}
function payrollStamp(stamp) {
  const date = new Date(stamp);
  return Number.isFinite(date.getTime()) ? date.toLocaleString("en-GB",{
    day:"numeric",month:"short",year:"numeric",hour:"2-digit",minute:"2-digit",timeZone:"Europe/London",timeZoneName:"short"
  }) : String(stamp ?? "");
}
let showPayCategories = false;
let printingHandover = false;
function payrollCalculationGuide(locked) {
  const introduction = '<details class="pay-disclosure pay-rules"><summary>'+I("file")+'How hours are calculated</summary>'+
    '<p><strong>Total hours</strong> = care hours + paid training + paid leave + exceptional paid hours. '+
    '<strong>Variance</strong> = total hours minus contracted hours. A positive variance means hours above contract. '+
    'Total hours already include the hours shown as weekend and overtime.</p>';
  if (locked && locked.payRules !== handoverRulesVersion) {
    return introduction+'<p><strong>Historical handover.</strong> Use the contracted, weekend and overtime hours saved in this signed version. '+
      'The rules in force at sign-off may have excluded some leave from overtime. Each signed version keeps its own figures.</p></details>';
  }
  return introduction+(locked ? '<p>This signed handover shows the figures saved at sign-off. The guide below explains the current rules.</p>' : '')+'<dl>'+
    '<div><dt>Care and training</dt><dd>Payroll credits the rostered hours of confirmed shifts, including future shifts. Recorded attendance and absence take precedence. '+
    'Payroll uses paid training from recorded attendance. Training during a shift replaces the overlapping care hours. '+
    'Time recorded as missed and unpaid earns zero hours. Time recorded as sick goes into sick leave.</dd></div>'+
    '<div><dt>Leave and exceptional hours</dt><dd>Annual, compassionate, maternity and sick leave each count once. '+
    'Taking time off a shift replaces the affected care hours with leave. If annual leave is booked alongside work, both credits count. '+
    'Unpaid leave and unpaid dependants’ leave show time off. Both reduce available cover and contribute zero paid or overtime hours. '+
    'Exceptional hours are a separate approved credit. They increase total hours and variance and are excluded from the overtime calculation.</dd></div>'+
    '<div><dt>Contract and overtime</dt><dd>For each person, use the contract for that Monday–Sunday week, including their repeating pattern or a one-week override. '+
    'Add care, paid training and paid leave. Any amount above that week’s contract is overtime. '+
    'Period overtime is the sum of the weekly overtime hours. A short week cannot reduce overtime earned in another week.</dd></div>'+
    '<div><dt>Weekend hours</dt><dd>Care worked on a shift starting on Saturday or Sunday qualifies, including a Sunday night continuing into Monday. '+
    'For the standard Friday shifts, early earns zero weekend hours, late and night qualify throughout, and the long day uses its configured final portion. '+
    'For custom, split and additional shift types, Friday duties qualify from the late-shift start time in force that day. '+
    'The same hour can qualify as both weekend and overtime. Payroll applies pay rates separately.</dd></div>'+
    '<div><dt>Rounding and dates</dt><dd>The rota shows decimal hours. For example, 7.25 h means 7 h 15 min. '+
    'Shift credit rounds to the nearest 15 minutes after adding the working intervals, including both parts of a split shift. '+
    'Overnight care and leave linked to the shift stay in its original rota week. Training uses its recorded attendance date.</dd></div>'+
    '</dl><p class="pay-example"><strong>Worked example</strong> · One person has a 35 h contract, 30 h of care (including 6 weekend hours), '+
    '2 h of paid training, 5 h of annual leave and 1 exceptional paid hour. The handover shows <strong>38 total hours</strong> and '+
    '<strong>+3 h variance</strong>. Of those hours, 37 count towards the weekly threshold, giving <strong>2 h overtime</strong>. '+
    'The 6 weekend hours are already in care.</p>'+
    '<p>Agency attendance is reported separately for invoice checks and is excluded from employee totals.</p></details>';
}
function payrollOverview(totals,staffScope) {
  const formatHours = minutes => hours(minutes).toLocaleString("en-GB")+" h";
  const variance = totals.Variance;
  const varianceLabel = variance < 0 ? "Below contract" : variance > 0 ? "Above contract" : "Contract difference";
  return summaryBar({
    tab:"payroll", region:"Payroll summary", sectionClass:"pay-overview",
    label:"Total payroll hours", value:formatHours(totals["Total hours"]), context:staffScope, disclosure:"Hours details",
    metrics:summaryMetric(I("file"),"Contracted hours",formatHours(totals["Contracted hours"]))+
      summaryMetric(I("overview"),varianceLabel,formatHours(Math.abs(variance)))+
      summaryMetric(I("clock"),"Overtime hours",formatHours(totals["Overtime hours"]))
  });
}
function payrollView({periods,start,end,locked,openVersion,record}) {
  const unlockEvent = locked && data.ledger.unlocks?.find(u=>u.weeks===locked.weeks && u.version===locked.version);
  const options = [...periods].reverse().map((p) => [
    p.weeks + "/" + p.version,
    periodLabel(p.start ?? 0,p.weeks) + " · signed v" + p.version,
  ]);
  for (const u of data.ledger.unlocks || [])
    if (reopenedPeriod(data.ledger,u.weeks) === u)
      options.unshift(["unlocked/"+u.weeks,periodLabel(u.start,u.weeks)+" · unlocked"]);
  options.unshift(["open", "Configured payroll period"]);
  const conflict = payrollOverlap(data.ledger,start,end,true);
  if (!locked && conflict) return '<div class="pane pay">'+tabTitleBar("Payroll",button("Choose payroll dates", "editPeriod", "cal"))+
    '<p class="impact">The configured period overlaps a signed handover for '+periodLabel(conflict.start ?? 0,conflict.weeks)+
    '.</p>'+select("Handover version","handoverChoice",options,handoverChoice)+'</div>';
  const report = locked?.report || periodReport(data, start, end, selectedPerson);
  if (selectedPerson && !report.some(p=>p.id===selectedPerson)) selectedPerson="";
  const rows = report.filter((p) => !selectedPerson || p.id === selectedPerson).sort(comparePlannerStaff);
  const cols = handoverColumns;
  const periodRows = rows.map(p=>handoverRow(p.total));
  const totals = sumReportColumns(periodRows,cols);
  const staffScope = selectedPerson ? rows[0].name :
    countLabel(periodRows.filter(row=>row["Total hours"]>0).length,"person","people")+" with payroll hours";
  const row = (label, v) =>
    '<tr><th class="first" scope="row">'+label+'</th>'+
    cols.map(k=>'<td>'+hours(v[k] || 0)+'</td>').join("")+'</tr>';
  const open = data.people.length > 0 && !locked;
  const unlocked = openVersion?.start===start;
  const entries = [...(rows[0]?.entries ?? [])].sort((a,b)=>a.day-b.day);
  const latest =
    locked && periods.filter((p) => p.weeks === locked.weeks).at(-1) === locked;
  const issues = locked ? [] : payrollIssues(data);
  const pendingTraining = open ? trainingToReconcile(data,start,end) : [];
  const staffControl = staffSelect(
    "payPerson",
    report, selectedPerson,
    {choices:[["","All staff"]], searchAlias:p=>p.payRef, picker:{searchLabel:"Find staff by name, ID or payroll reference"}},
  );
  const handoverOptions = '<details class="head-menu"><summary>' + I("sliders") + 'Handover options</summary><div class="head-menu-panel">' +
    (periods.length ? select("Handover version", "handoverChoice", options, handoverChoice) : "") +
    button(locked || unlocked ? "Configure payroll period" : "Choose payroll dates","editPeriod","cal")+
    '<button class="btn" data-action="printPay" data-person="'+esc(selectedPerson)+'" data-first="'+(start*7)+
    '" data-last="'+(end*7-1)+'" data-record="'+esc(record)+'"'+(printingHandover ? ' disabled' : '')+'>' + I("print") + 'Print handover</button>' +
    '</div></details>';
  const blockers = [pendingTraining.length && "pendingTraining",issues.length && "payRefIssues"].filter(Boolean);
  const payrollActions =
    (open ? '<button class="btn primary" data-action="closePay"'+(blockers.length ? ' disabled aria-describedby="'+blockers.join(" ")+'"' : '')+'>'+
      I("check") + (unlocked ? "Re-sign unlocked period" : "Sign off period")+'</button>' : "") +
    (latest && !openVersion ? button("Unlock period", "unlockPay", "unlock") : "");
  return (
    '<div class="pane pay'+(selectedPerson ? ' individual-pay' : '')+'">'+tabTitleBar("Payroll",payrollActions)+
    payrollOverview(totals,staffScope)+
    '<div class="period-dates"><div class="pay-period-title">'+I("cal")+'<strong>'+periodLabel(start,end)+'</strong></div> '+
    '<span class="pay-status'+(locked ? ' signed' : unlocked ? ' unlocked' : '')+'">'+I(locked ? "lock" : unlocked ? "unlock" : "file")+
    (locked ? "Signed v"+locked.version : unlocked ? "Unlocked period" : "Open payroll handover")+'</span> '+
    (locked ? '<small>Signed by '+esc(locked.actor)+' · '+esc(payrollStamp(locked.stamp))+'</small>' :
      unlocked ? '<small>Unlocked by '+esc(openVersion.actor)+'<span class="period-note"> · '+esc(openVersion.reason)+'</span></small>' : '')+
    '</div><div class="tab-filters pay-controls"><div class="head-fields">'+staffControl+handoverOptions+'</div></div>'+
    (unlockEvent ? '<p class="sub">Unlocked by '+esc(unlockEvent.actor)+' · '+esc(payrollStamp(unlockEvent.stamp))+' · '+esc(unlockEvent.reason)+'</p>' : "")+
    (locked?.change === "deleteTraining"
      ? '<div class="impact">Correction to v'+locked.prior+' · Deleted training · '+esc(locked.sessionTitle)+
        '<br>'+esc(locked.reason)+locked.changes.map(c=>'<br>'+esc(c.person)+' · '+esc(c.payRef||"")+' · '+
          (Object.entries(c.delta).map(([k,v])=>esc(k)+' '+(v>0?"+":"")+hours(v)+' h').join(' · ') || 'No change in hours')).join("")+'</div>'
      : locked?.prior
      ? "<p>Correction to v" +
        locked.prior +
        " · " +
        esc(locked.person) +
        " · " +
        esc(locked.entry) +
        " · " +
        esc(locked.change) +
        " · " +
        esc(locked.reason) +
        "</p><p>Original entry · " +
        entrySummary(locked.before) +
        ". Revised entry · " +
        entrySummary(locked.after) +
        "</p><p>Change in hours: " +
        Object.entries(locked.delta)
          .map(([k, v]) => esc(k) + " " + (v > 0 ? "+" : "") + hours(v))
          .join(" · ") +
        "</p>"
      : "") +
    (pendingTraining.length ? '<details class="training-review" id="pendingTraining"><summary>Reconcile training attendance before sign-off · '+
      countLabel(pendingTraining.length,"record","records")+'</summary><ul>'+pendingTraining.map(r=>
        '<li>'+command(r.person+' · '+r.title+' · '+short(r.day)+(r.reason?' · '+r.reason:''), "paytraining", JSON.stringify([r.session,r.personId,r.day]), "book")+'</li>').join("")+'</ul></details>' : "") +
    (issues.length ? '<details class="training-review" id="payRefIssues"><summary>Check payroll references before sign-off · '+
      countLabel(issues.length,"staff member","staff members")+'</summary><p>Missing or duplicate payroll references. Update these in Staff → Edit profile.</p><ul>'+
      issues.map(issue=>'<li>'+esc(issue)+'</li>').join("")+'</ul></details>' : '')+
    '<div class="pay-report-head"><h3>'+(selectedPerson ? "Weekly breakdown" : "Staff hours")+'</h3>'+
    '<label><input type="checkbox" id="payCategories" aria-controls="payReport"'+(showPayCategories ? ' checked' : '')+'> Show hour categories</label></div>'+
    '<div id="payReport" class="payScroll'+(showPayCategories ? '' : ' pay-condensed')+'" role="region" aria-label="Payroll hours" tabindex="0"><table>'+
    (selectedPerson && rows[0] ? '<caption>' + esc(rows[0].name) + ' · ' + esc(rows[0].payRef || rows[0].id) + '</caption>' : '') +
    '<thead><tr><th class="first" scope="col">' + (selectedPerson ? "Payroll week" : "Payroll recipient") + '</th>' +
    cols.map(c=>'<th scope="col">'+payLabel(c)+"</th>").join("") +
    "</tr></thead><tbody>" +
    rows
      .map(
        (p) =>
          selectedPerson ? p.rows.map((w,i) => row(
            "Week " + (i+1) + " · " + short((start+i)*7) + " – " + short((start+i)*7+6),handoverRow(w))).join("") :
            row('<button data-personpay="'+esc(p.id)+'"><span>'+esc(p.name)+'</span> <small>'+
              esc(p.payRef || p.id+" · missing payroll reference")+'</small></button>',handoverRow(p.total))
      ).join("") + '</tbody><tfoot>'+row(selectedPerson ? "Period total" : "All staff total",totals)+'</tfoot></table></div>'+
    payrollCalculationGuide(locked)+
    (!selectedPerson ? agencyHours(locked ? (locked.agencyBookings ?? []) : agencyBookings().filter(b=>b.day>=start*7 && b.day<end*7)) : "") +
    (selectedPerson && rows[0] ? '<details class="threshold pay-disclosure"><summary>'+I("clock")+'Weekly overtime calculation</summary>' +
      rows[0].rows.map((w,i)=>'<p>Week '+(i+1)+' · '+
        (w["Overtime qualifying"] != null ? hours(w["Overtime qualifying"])+' h qualifying · ' : '')+
        hours(w.Contract)+' h contracted · '+hours(w.Overtime)+' h overtime</p>').join("") + '</details>' : "") +
    (!locked && selectedPerson
      ? '<section class="pay-entries"><h3>Shift hours and exceptions</h3>'+
        (entries.length ? entries.map(payEntryCard).join("") : '<p class="sub">No shift entries or exceptional paid hours in this period.</p>')+'</section>'
      : "") +
    "</div>"
  );
}
document.addEventListener("change", (ev) => {
  if (ev.target.id === "payCategories") {
    showPayCategories = ev.target.checked;
    $("#payReport").classList.toggle("pay-condensed",!showPayCategories);
    return;
  }
  if (ev.target.id === "handoverChoice") {
    handoverChoice = ev.target.value;
    content();
    ($(".pay .head-menu summary") || $("#handoverChoice"))?.focus({preventScroll:true});
  }
});
function removalDetails(a,{deficits,pay}) {
  const parts=["Care hours","Training hours",...leaveTypes,"Exceptional hours","Weekend hours","Overtime hours"].filter(key=>pay[key]);
  const total=pay["Total hours"];
  const change=key=>esc(key)+" "+(pay[key]<0 ? "added" : "removed")+" · <strong>"+hours(Math.abs(pay[key]))+" h</strong>";
  const simple=parts.length===1 && pay[parts[0]]===total;
  const payroll='<section class="removal-section"><h3>'+I("clock")+'Payroll impact</h3><p>'+
    (simple ? change(parts[0]) : total ? change("Total hours") : "Total hours unchanged")+'</p>'+
    (!simple && parts.length ? '<details><summary>Hours breakdown</summary><ul>'+parts.map(k=>'<li>'+change(k)+'</li>').join("")+'</ul></details>' : '')+'</section>';
  const cover='<section class="removal-section"><h3>'+I(deficits.length ? "alert" : "shield")+'Cover after deletion</h3>'+
    (deficits.length ? '<details class="removal-gaps"'+(deficits.length<=2 ? ' open' : '')+'><summary>'+countLabel(deficits.length,"new or worsened shortfall","new or worsened shortfalls")+
      '</summary><ul>'+deficits.map(g=>'<li><b>'+esc(gapName(g))+'</b> · '+short(g.day)+'<br>'+esc(gapTime(g,true))+
        ' · <strong>'+g.have+' of '+g.need+'</strong></li>').join("")+'</ul></details>' :
      '<p>No new or worsened shortfalls</p>')+'</section>';
  const attendance = data.ledger.actuals.find(r => r.id === a.id);
  const linked=(data.ledger.bookings ?? []).filter(b=>b.rows.some(r=>r.shift===a.id));
  const records=[...(attendance ? ["Attendance record"] : []),...linked.map(b=>b.category),
    ...(data.ledger.shiftNotes?.[a.id] ? ["Shift note"] : [])];
  const latestByWeek=new Map(data.ledger.publications.map(issue=>[issue.week,issue]));
  const republish=[...latestByWeek.values()].filter(issue=>issue.shifts.some(s=>s.id===a.id))
    .map(issue=>issue.week).sort((first,second)=>first-second);
  return '<div class="removal-impact">'+payroll+cover+'</div>'+
    (records.length ? '<p class="removal-note"><strong>Also removed from this shift</strong><br>'+records.map(esc).join(" · ")+'</p>' : '')+
    (republish.length ? '<p class="removal-note">'+I("publish")+'Republish '+(republish.length===1 ? 'the week of ' : 'the weeks of ')+
      republish.map(w=>short(w*7)).join(" and ")+' to update the staff planner.</p>' : '');
}
function removalShiftSummary(a) {
  const [style,icon]=styleOf(a.kind);
  return '<header class="removal-shift '+style+'">'+I(icon)+'<div><strong>'+esc(getPerson(a.person).name)+'</strong><p>'+
    esc(shiftLabel(a.kind,a.day))+' · '+esc(briefDutyTime(ranges(a),a.day))+'</p><small>'+esc(roleText(assignedRole(data,a)))+
    (a.status==="Confirmed" ? "" : ' · '+esc(a.status))+'</small></div></header>';
}
function openWithdrawal(a,reason="") {
  if (shiftLockedPeriod(data,a)) { toast("Unlock this period in Payroll before deleting the shift."); return; }
  const impact=withdrawalImpact(data,a);
  decisionForm("Delete shift",long(a.day),
    '<div class="directory-form removal-form">'+removalShiftSummary(a)+removalDetails(a,impact)+
    field("Reason for deletion (required)","withdrawReason",reason,"text","required")+'</div>',
    () => ({type:"withdraw",id:a.id,shiftRev:a.rev,reviewedWithdrawal:impact.review,reason:$("#withdrawReason").value}),
    decisionActions("Delete shift", "trash", "btn danger","Keep shift"));
  const reasonInput=$("#withdrawReason"), confirm=drawer.querySelector('[data-action="commitDecision"]');
  const checkReason=()=>{confirm.disabled=!reasonInput.value.trim();};
  reasonInput.oninput=checkReason;
  checkReason();
}
function openOverrideWithdrawal(id) {
  let impact;
  try { impact=overrideWithdrawalImpact(data,id); }
  catch (error) { toast(error.message); return; }
  const {shift,conflicts,removal}=impact;
  const rev=data.ledger.rev;
  const label=removal ? "Withdraw override and remove shift" : "Withdraw override";
  decisionForm(label,short(shift.day),
    '<div class="directory-form removal-form">'+removalShiftSummary(shift)+(removal ?
      "<p>Withdrawing this override removes the shift from the working rota.</p>" +
      conflicts.map(c=>"<p>"+esc(c.text)+"</p>").join("") + removalDetails(shift,removal) :
      "<p>This shift can stay assigned under the current agreements and approvals.</p>")+'</div>',
    () => ({type:"withdrawAgreementOverride",id,rev,reviewedWithdrawal:removal?.review ?? null}),
    decisionActions(label, "unavailable", "btn danger"));
}
document.addEventListener("click", (e) => {
  const b = e.target.closest("button");
  if (!b) return;
  if (b.dataset.withdraw) {
    const a = data.shifts.find((x) => x.id === b.dataset.withdraw);
    openWithdrawal(a);
  }
  if (b.dataset.action === "unlockPay") {
    const [start,end] = chosenPeriod();
    const period = payrollPeriods(data.ledger).findLast(p => p.weeks === end && (p.start ?? 0) === start);
    if (!period) return;
    decisionForm("Unlock payroll period",periodLabel(start,end),
      decisionNotice("unlock","Managers can edit this period again. Signed v"+period.version+" stays available to view and print.")+
      field("Reason for unlocking","unlockReason",""),
      () => ({type:"unlock",weeks:end,version:period.version,reason:$("#unlockReason").value}),
      decisionActions("Unlock period", "unlock"));
  }
});
document.addEventListener("change", (ev) => {
  if (ev.target.id === "trMode") {
    $("#timedFields").hidden = ev.target.value === "direct";
    $("#directField").hidden = ev.target.value === "timed";
  }
  if (ev.target.id==="targetBand") {
    const band=ev.target.value, draft=targetDrafts.get(band);
    targetForm(draft?.edits.size ? draft.day : readDay("targetDay"),band);
  }

  if (ev.target.id === "payPerson") {
    selectedPerson = ev.target.value;
    content();
    $("#payPerson")?.focus({preventScroll:true});
  }
});
document.addEventListener("click", async (ev) => {
  const b = ev.target.closest("button");
  if (!b) return;
  const cmd = b.dataset.action;
  if (b.dataset.personpay) {
    selectedPerson = b.dataset.personpay;
    content();
    $("#payPerson")?.focus();
    return;
  }
  if (cmd === "weekendSettings") { weekendSettings(); return; }
  if(cmd==="copyWeek"){
    if (!closePanel()) return;
    let firstDestination=week+1;
    let locked;
    while ((locked=lockedPeriod(data.ledger,firstDestination*7))) {
      firstDestination=locked.weeks;
    }
    decisionForm("Copy allocated shifts",weekTitle(),dateField("Destination week","copyTo",firstDestination*7)+
      '<p class="sub">This copies planned employee shifts. Enter agency cover, leave, sickness and training separately for the destination week.</p>'+
      '<p id="copyRetired" class="sub" aria-live="polite"></p>',
      ()=>({type:"copyWeek",week,to:weekOfDay(readDay("copyTo"))}), decisionActions("Copy week", "copy"));
    const showOmitted = () => {
      const to = weekOfDay(readDay("copyTo"));
      const count = copySourceShifts(data,week).filter(s=>shiftRetiredOn(data.ledger,s.kind,s.day+(to-week)*7)).length;
      $("#copyRetired").textContent = count ? countLabel(count,"shift uses","shifts use")+" a type retired by its destination date and will be skipped." : "";
    };
    $("#copyTo").oninput = showOmitted;
    showOmitted();
    return;
  }
  if (cmd === "editPeriod") {
    const start = nextPayrollStart(data.ledger,payStart ?? week,periodWeeks);
    decisionForm("Payroll period",tab==="payroll" ? "Payroll" : "Settings",dateField("Week beginning","payStart",start*7) +
      select("Period length","payWeeks",[[4,"4 weeks"],[5,"5 weeks"]],periodWeeks)+
      '<p id="payRange" class="sub" aria-live="polite"></p>',
      () => ({type:"payrollWindow",start:readDay("payStart")/7,length:Number($("#payWeeks").value)}));
    const previewDates = () => {
      const first = readDay("payStart")/7, end = first+Number($("#payWeeks").value);
      const conflict = validWeek(first) && payrollOverlap(data.ledger,first,end);
      $("#payRange").textContent = validWeek(first) ? periodLabel(first,end) : "";
      $("#decisionError").textContent = !validWeek(first) ? "Choose a Monday for the start of the payroll period." : conflict ? "Already signed: "+periodLabel(conflict.start ?? 0,conflict.weeks)+
        ". Choose dates outside this period." : "";
      drawer.querySelector('[data-action="commitDecision"]').disabled = !validWeek(first) || !!conflict;
    };
    $("#payStart").oninput = $("#payWeeks").onchange = previewDates;
    previewDates();
    return;
  }
  if (b.dataset.deletesession) {
    const session = data.sessions.find(s=>s.id===b.dataset.deletesession);
    const periods = trainingLockedPeriods(data,session);
    if (periods.length) { panel("Training in signed payroll",esc(session.title),"<p>Unlock the affected periods in Payroll before deleting this session.</p>"+periods.map(p=>"<p>"+periodLabel(p.start??0,p.weeks)+"</p>").join("")); return; }
    const removal=trainingRemovalCredit(data,session);
    decisionForm("Delete training session",esc(session.title),
      "<p>"+short(session.day)+" · "+sessionTime(session)+" · "+countLabel(session.people.length,"booking","bookings")+
      "</p>"+decisionNotice("trash","Removing this session from Training and the working rota also removes "+
      countLabel(removal.count,"attendance record","attendance records")+" and "+
      hours(removal.paid)+" h of training credit"+(removal.sick ? " and "+hours(removal.sick)+" h of sick leave" : "")+". Cover and payroll will be recalculated.",true),
      () => ({type:"deleteTraining",id:session.id}), decisionActions("Delete session", "trash", "btn danger"));
    return;
  }
  if (cmd === "printPay") {
    if (printingHandover) return;
    const panel=b.closest(".pay");
    const snapshot=panel.cloneNode(false);
    const sections=b.dataset.person ? ".tab-titlebar,.period-dates,.pay-rules,.payScroll,.threshold" : "*";
    for (const child of panel.children)
      if (child.matches(sections)) snapshot.append(child.cloneNode(true));
    snapshot.querySelector(".pay-rules")?.setAttribute("open","");
    snapshot.querySelectorAll(".pay-overview, .pay-report-head, .tab-filters, .tab-titlebar > button").forEach(node=>node.remove());
    if (b.dataset.person) snapshot.querySelector(".period-note")?.remove();
    snapshot.querySelectorAll("[id]").forEach(node=>node.removeAttribute("id"));
    snapshot.classList.add("pay-print");
    snapshot.prepend(document.querySelector("#mast .brand").cloneNode(true));
    const {person,first,last,record}=b.dataset;
    printingHandover=true;
    b.disabled=true;
    try {
      await auditView("print payroll",person,Number(first),Number(last),record);
      document.body.append(snapshot);
      window.print();
    } catch (error) {
      toast(error.message);
    } finally {
      snapshot.remove();
      printingHandover=false;
      const current=$('[data-action="printPay"]');
      if (current) current.disabled=false;
    }
    return;
  }
  if (cmd === "bookTraining" || b.dataset.editsession) {
    const existing = data.sessions.find((s) => s.id === b.dataset.editsession);
    const originalMode=existing?.mode ?? (existing && existing.start==null ? "direct" : "timed");
    decisionForm(
      existing ? "Amend training" : "Book training",
      weekTitle(),
      field("Session title", "trTitle", existing?.title || "", "text", "required") +
        '<fieldset class="training-fieldset"><legend>Schedule</legend>' +
        dateField("Date", "trDay", existing?.day ?? week * 7) +
        select(
          "Session time",
          "trMode",
          [
            ["timed", "Start and finish times"],
            ["direct", "Duration only"],
          ],
          originalMode,
        ) +
        '<div class="pair" id="timedFields">' +
        field(
          "Start",
          "trStart",
          existing?.start != null ? clock(existing.start) : "09:00",
          "time",
        ) +
        field(
          "Finish",
          "trEnd",
          existing?.end != null ? clock(existing.end) : "12:00",
          "time",
        ) +
        '</div><div id="directField" hidden>' +
        numHours(
          "Duration in hours",
          "trHrs",
          existing ? hours(existing.credit) : 3,
        ) +
        '<p class="sub">Use start and finish times if an attendee has a shift on this date.</p></div></fieldset><div class="field"><span>Attendees</span><button type="button" class="btn" data-staff-picker-for="trPeople" aria-haspopup="dialog"></button>' +
        '<select multiple hidden id="trPeople" aria-label="Attendees">' +
        data.people.filter(p=>!isArchived(data,p.id) || existing?.people.includes(p.id)).sort(comparePlannerStaff)
          .map(p=>'<option value="'+esc(p.id)+'"'+(existing?.people.includes(p.id) ? " selected" : "")+'>'+esc(p.name)+'</option>').join("") +
        '</select></div>',
      () => ({
        type: "session",
        id: existing?.id,
        day: readDay("trDay"),
        mode: $("#trMode").value,
        // An amendment inherits its original training context.
        title: $("#trTitle").value,
        individual: false,
        people: Array.from($("#trPeople").selectedOptions, option=>option.value),
        start: minutes($("#trStart").value),
        end: trainingFinish(minutes($("#trStart").value),minutes($("#trEnd").value)),
        unpaid: 0,
        credit: existing && originalMode === "direct" && $("#trMode").value === "direct" &&
          $("#trHrs").valueAsNumber === hours(existing.credit)
          ? existing.credit : wholeMinutesFromHours($("#trHrs").valueAsNumber),
      }), decisionActions(existing ? "Save changes" : "Save booking","check"),
    );
    const attendees = $("#trPeople");
    const attendeeButton = $('[data-staff-picker-for="trPeople"]');
    const showAttendees = () => {
      const names = Array.from(attendees.selectedOptions,o=>o.textContent);
      const label = names.length===0 ? "Choose attendees" : names.length===1 ? names[0] : names.length+" attendees selected";
      setButtonLabel(attendeeButton,"people",label);
      attendeeButton.setAttribute("aria-label","Choose attendees"+(names.length ? ", "+label : ""));
    };
    attendees.onchange = showAttendees;
    showAttendees();
    $("#trMode").dispatchEvent(new Event("change", { bubbles: true }));
    watchBookingLock(()=>{
      const event=pendingDecision();
      return trainingBookingLock(data,{...event,context:sessionContext(event,existing),start:event.mode==="direct"?null:event.start}) ||
        (existing && trainingBookingLock(data,existing));
    });
  }
  if (cmd === "closePay") {
    const [start,end] = chosenPeriod();
    const prior = reopenedPeriod(data.ledger,end);
    const resign = prior && prior.start === start;
    decisionForm(resign ? "Re-sign unlocked period" : "Sign off period",periodLabel(start,end),
      decisionNotice("lock",resign ? "Issue version "+(prior.version+1)+" for all staff. The original signed dates stay reserved." :
        "Sign this handover for all staff. These dates will be locked for payroll."),
      () => ({type:"close",start,weeks:end,...(resign ? {resignVersion:prior.version} : {})}),
      decisionActions(resign ? "Re-sign period" : "Sign off period","check"));
  }
  if (b.dataset.attend) {
    const [session, person] = b.dataset.attend.split(","),
      s = data.sessions.find((x) => x.id === session),
      a = data.ledger.attendance[session + "-" + person];
    attendanceForm(s,person,a);

  }
  if (b.dataset.departure) {
    if (closePanel()) openDeparture(b.dataset.departure);
    return;
  }
  if (cmd==="returnPayroll") { returnToPayroll(); return; }
  if (b.dataset.paycredit) { openExceptionalPay(b.dataset.paycredit,Number(b.dataset.payDay)); return; }
  if ((b.dataset.paytraining || b.dataset.sicktraining) && closePanel()) {
    const [session,person,day]=JSON.parse(b.dataset.paytraining ?? b.dataset.sicktraining);
    openRecordWorkspace("training",day,person);
    attendanceForm(data.sessions.find(s=>s.id===session),person,data.ledger.attendance[session+"-"+person],Boolean(b.dataset.sicktraining));
    return;
  }
  if (b.dataset.actual || b.dataset.payleave || b.dataset.shiftattendance || b.dataset.editleave) {
    const id=b.dataset.actual ?? b.dataset.payleave ?? b.dataset.shiftattendance ?? b.dataset.editleave;
    const records=workedEntries(data);
    const record=records.get(id);
    if (!record || !closePanel()) return;
    const linked=bookingFor(data,id,b.dataset.payleave ? (record.pairedLeave ? "Annual leave" : record.absence?.category ?? record.category) :
      record.pairedLeave ? "Sick leave" : undefined);
    if (b.dataset.editleave) editRecordedHours(id,true);
    else if (b.dataset.payleave) {
      const row=linked && datedLeaveRows(linked,records).find(r=>r.key===id || r.shift===id);
      const leaveDay=linked?.week!=null ? linked.week*7 : row?.day ?? recordedLeaveEntry(record)?.rows[0].day ?? record.day;
      openRecordWorkspace("leave",leaveDay,record.person);
      if (linked) openBooking(linked); else openRecordedLeave(id);
    } else {
      const shift=data.shifts.find(s=>s.id===id);
      const fromPayroll = tab === "payroll" && shift;
      if (fromPayroll) revealShiftRow(shift);
      openRecordWorkspace("rota", shift?.day ?? record.day, record.person);
      if (linked) openBooking(linked);
      else if (b.dataset.actual && shift && (record.absence?.category ?? record.category)==="Sick leave") sicknessForm(shift);
      else editRecordedHours(id,b.dataset.actual && !shift && leaveTypes.includes(record.absence?.category ?? record.category));
      if (fromPayroll) locateOpenShift(shift);
    }
    return;
  }
  if (cmd === "commitDecision") {
    if (drawer.dataset.saving) return;
    const formBody = drawer.querySelector(".drawer-main");
    const missing = formBody.querySelector(".agency-form select:required:invalid");
    if (missing) {
      missing.focus();
      missing.reportValidity();
      return;
    }
    b.dataset.confirmLabel ??= b.textContent;
    b.dataset.confirmIcon ??= b.querySelector("svg").dataset.icon;
    drawer.dataset.saving="true";
    formBody.inert = true;
    b.disabled = true;
    try {
      const input = retryDecision ?? {rev:data.ledger.rev,...pendingDecision(),operation:crypto.randomUUID()};
      rememberDecision(input.operation,selectedPerson);
      let receipt;
      try {
        receipt=await api("decision",input);
      } catch (error) {
        if (error.status) {
          retryDecision=null;
          rememberDecision(null);
          drawer.querySelectorAll("[data-retry-lock]").forEach(el=>{el.disabled=false;delete el.dataset.retryLock;});
          setButtonLabel(b, b.dataset.confirmIcon, b.dataset.confirmLabel);
          if (error.status===409 && ["agencyProfile","agencyWorkerProfile"].includes(input.type)) {
            await reload();
            closePanel(true);
            render(true);
            const dir=readAgencyDirectory(data.ledger);
            const records=input.type==="agencyProfile" ? dir.agencies : dir.workers;
            const entry=records.find(r=>r.id===input.id);
            if (entry || !input.id) directoryProfile(input.type,entry,input.agencyId);
            toast(input.id && !entry ? "This entry has already been deleted." : "The rota changed. Review the current details before saving.");
            return;
          }
          if (error.status===409 && input.type==="deleteAgencyBooking") {
            await reload();
            closePanel(true);
            render(true);
            const booking=agencyBookings().find(x=>x.id===input.id);
            if (booking) agencyForm(booking);
            toast(booking ? "The rota changed. Review the booking before deleting." : "This booking has already been removed.");
            return;
          }
          if (error.status===409 && input.type==="deleteAgreement") {
            await reload();
            agreementList(input.person);
            toast("The rota changed. Review the current agreements before deleting.");
            return;
          }
          if (error.status===409 && input.type==="withdrawAgreementOverride") {
            await reload();
            closePanel(true);
            render(true);
            openOverrideWithdrawal(input.id);
            if ($("#decisionError")) $("#decisionError").textContent="The rota changed. Check the updated details before confirming.";
            return;
          }
          if (error.status===409 && input.type==="withdraw") {
            await reload();
            const current=data.shifts.find(s=>s.id===input.id);
            if (current && !shiftLockedPeriod(data,current)) openWithdrawal(current,input.reason);
          }
          if (error.status===409 && input.type==="attendance" && refreshAttendanceLock) {
            refreshAttendanceLock(await api("rota"));
            if ($("#decisionError").dataset.locked) return;
          }
          if (error.status===409 && input.type==="departure") {
            const latest=await api("rota");
            const current=latest.shifts.find(s=>s.id===input.id);
            const period=current && attendanceLock(latest,current.day,current);
            if (period) {
              $("#departureImpact").hidden=true;
              showDecisionLock(period);
              return;
            }
          }
          throw error;
        }
        retryDecision=input;
        drawer.querySelectorAll(".drawer-main input:enabled,.drawer-main select:enabled,.drawer-main textarea:enabled").forEach(el=>{el.disabled=true;el.dataset.retryLock="true";});
        setButtonLabel(b, "refresh", "Retry same save");
        throw Error("The save response was lost. Retry this same save to confirm the result.");
      }
      if (input.type==="close") handoverChoice=(receipt.weeks ?? input.weeks)+"/"+(receipt.version ?? (input.resignVersion || 0)+1);
      if (input.type==="payrollWindow") handoverChoice="open";
      if (input.type==="unlock") handoverChoice="unlocked/"+input.weeks;
      retryDecision=null;
      formChanged=false;
      try { await reload(); }
      catch {
        closePanel(true);
        weekMemo=null;
        panel(input.type==="publish" ? "Week published" : "Changes saved","Manager workspace",
          "<p>Your change was saved. "+esc(savedMessage(receipt))+". Reload to see the updated records.</p>",
          button("Reload saved rota", "recoverSaved", "refresh", "btn primary"));
        return;
      }
      rememberDecision(null);
      weekMemo = null;
      if (input.type === "target") {
        targetDrafts.delete(input.band);
        formChanged = [...targetDrafts.values()].some(draft=>draft.edits.size);
        render(true);
        targetForm(input.day,input.band);
        toast("Shift Staffing Targets saved");
        return;
      }
      if (["shiftType","deleteShiftType"].includes(input.type)) {
        closePanel(true); render(true); manageShiftTypes(); toast(input.type==="deleteShiftType" ? "Shift retirement saved" : "Shift type saved"); return;
      }
      if (input.type === "role") {
        const savedId = input.id || roleList(data).find(r=>r.name===roleTitle(input.name.trim()))?.id;
        manageRoles(savedId); toast("Role saved"); return;
      }
      closePanel(true);
      render(true);
      if (input.type === "agreement" || input.type === "deleteAgreement") agreementList(input.person);
      toast(input.type === "deleteTraining" ? "Training session deleted" : savedMessage(receipt));

    } catch (e) {
      $("#decisionError").textContent = e.message;
      $("#decisionError").scrollIntoView({block:"nearest"});
      b.disabled = false;
    } finally {
      formBody.inert = false;
      delete drawer.dataset.saving;
    }
  }
});
function followDepartureDate(shift,original,dateInput,timeInput) {
  let suggested=true;
  timeInput.addEventListener("input",()=>{suggested=false;});
  dateInput.addEventListener("input",()=>{
    if (suggested) {
      const day=dateInput.value==="" ? undefined : Number(dateInput.value);
      timeInput.value=clock(departureSuggestion(shift,original,day).minute);
    }
  });
}
function editRecordedHours(id,leaveEdit=false) {
  const previous=data.ledger.actuals.find(r=>r.id===id);
  const source = data.shifts.find((s) => s.id === id && s.status === "Confirmed");
  if (!source && !previous) {
    toast("This attendance record is no longer available.");
    return;
  }
  const a = workedEntries(data).get(id) || {
    id: source.id,
    person: source.person,
    day: source.day,
    category: "Care worked",
    minutes: source.credit,
    weekend: 0,
  };
  const leaveComponent=!!(leaveEdit && !source && previous?.absence);
  const recordedWeekend=a.review ? previous?.weekend : null;
  const split = source?.kind === "Split";
  const displayedParts = !a.assumed && a.intervals?.length ? a.intervals : split ? ranges(source) : [];
  const secondOnly=split && displayedParts.length===1 && a.singleSecondOffset!=null;
  const actualPair = (index,startId,endId) => {
    const part=secondOnly ? (index===1 ? displayedParts[0] : null) : displayedParts[index];
    return '<div class="pair">'+field(split ? "Actual start "+(index+1) : "Actual start (if different)",
      startId,part ? clock(part[0]) : "","time")+field(split ? "Actual finish "+(index+1) : "Actual finish",
      endId,part ? clock(part[1]) : "","time")+"</div>";
  };
  decisionForm(
    leaveEdit ? "Amend recorded leave" : "Record shift attendance",
    esc(getPerson(a.person ?? source?.person)?.name) + " · " + short(a.day),
    (source ? '<p class="badge-line">'+esc(shiftLabel(source.kind,source.day))+' · '+cardTime(ranges(source),source.day)+'</p>' : "") +
      (a.absence && !leaveComponent
        ? '<div class="impact warn">'+(source ? outcomeLines(source,a) : esc(a.absence.category)+" · "+hours(a.absence.minutes)+" h. ")+
          'Saving a single category replaces this worked and leave split.</div>'+
          noteDisplay(previous?.absenceReason,"Recorded absence reason · managers only")
        : "") +
      (leaveEdit ? alphabeticalSelect("Leave category","category",
        (tab==="rota" ? ["Sick leave"] : leaveTypes.filter(c=>c!=="Sick leave" || (a.absence?.category ?? a.category)==="Sick leave")).map(c=>[c,c]),a.absence?.category ?? a.category)
        : "") +
      (!leaveEdit && leaveTypes.includes(a.category) && !a.absence ?
        '<p class="impact warn">Saving worked hours replaces the recorded '+esc(a.category.toLowerCase())+' for this shift.</p>' : "") +
      (source ? '<div class="attendance-total"><label for="actualHours" id="actualHoursLabel">Credited hours</label> <input id="actualHours" type="text" value="'+hours(a.minutes)+'" readonly> h</div>' +
        '<label class="attendee" id="noWorkRow"><input type="checkbox" id="noWork" ' +
        (a.category==="Care worked" && a.minutes===0 && !a.roundedWorkInterval && !a.assumed ? "checked" : "") + '> No hours worked</label>'
        : numHours(leaveEdit ? "Leave hours" : "Worked hours", "actualHours", hours(leaveComponent ? a.absence.minutes : a.minutes))) +
      '<div id="workedTimes">' +
      (source && ranges(source).at(-1)[1] >= (source.day+1)*1440 ? select(split ? "First interval starts on" : "Actual start date","actualDay",
        [["","Choose the date when work started"],...[a.day,a.day+1].map(d=>[String(d),long(d)])],
        displayedParts.length ? String(dayOfMinute(displayedParts[0][0])-(secondOnly ? a.singleSecondOffset : 0)) : "") : "") +
      (source ? actualPair(0,"actStart","actEnd") : "") +
      (split ? actualPair(1,"actStart2","actEnd2") + splitDateChoice("actualSecondDay",secondOnly ? a.singleSecondOffset : displayedParts.length===2 ?
        dayOfMinute(displayedParts[1][0])-dayOfMinute(displayedParts[0][0]) : "") + '<p class="sub">If only one interval was worked, leave the other pair empty.</p>' : "") +
      '</div>' +
      (source ? '<p class="sub" id="actualDates"></p><p class="badge-line" id="actualPremium"></p>' : "") +
      (leaveEdit && source ? '<div class="attendance-action">'+command("Change to part-shift leave", "departure", id, "clock")+'</div>' : "")+
      (a.review
        ? '<p class="impact">Plan changed. Review attendance and weekend credit before sign-off.' +
          (Number.isFinite(recordedWeekend) ? " The previous record shows "+hours(recordedWeekend)+" weekend hours before training deductions." : "") +
          "</p>"
        : "") +
      '<div id="actualAbsenceReason">'+absenceReasonField(previous?.absenceReason)+'</div>'+
      field("Reason for correction (required)", "adjustReason", ""),
    () => {
      const draft=readDraft();
      const minutes=leaveComponent ? draft.minutes : projectActualAttendance(data,source,previous,draft).minutes;
      return {...draft,type:"actual",id:a.id,minutes,...(leaveComponent ? {leaveComponent:true} : {}),
        ...($("#actualAbsenceReason").hidden ? {} : {absenceReason:$("#absenceReason").value}),
        reason:$("#adjustReason").value};
    },
  );
  const timeIds = split ? [["actStart","actEnd"],["actStart2","actEnd2"]] : [["actStart","actEnd"]];
  const selectedCategory=()=>leaveEdit ? $("#category").value : "Care worked";
  function readDraft() {
    const category=selectedCategory();
    if (!source) return {category,minutes:enteredMinutes("actualHours")};
    const noWork=category==="Care worked" && $("#noWork").checked;
    if (category!=="Care worked" || noWork) return {category,noWork};
    const pairs=timeIds.map(ids=>ids.map(id=>$("#"+id).value));
    const entered=pairs.filter(pair=>pair.some(Boolean));
    if (entered.some(pair=>!pair.every(Boolean))) throw Error("Enter a start and finish for each worked interval.");
    const parts=entered.map(pair=>pair.map(minutes));
    const offset=$("#actualSecondDay")?.value;
    const selected=$("#actualDay")?.value;
    const secondOnly=split && parts.length===1 && !pairs[0][0];
    const day=selected ? Number(selected) : null;
    const actualDay=secondOnly ? (day ?? source.day)+Number(offset || 0) : day;
    return {category,noWork,actualDay,...(secondOnly ? {singleSecondOffset:Number(offset || 0)} : {}),
      ...(split ? {parts:parts.length ? parts : null,secondDayOffset:parts.length===2 && offset ? Number(offset) : null}
        : {start:parts[0]?.[0] ?? null,end:parts[0]?.[1] ?? null})};
  }
  function showAbsenceReason() {
    $("#actualAbsenceReason").hidden = selectedCategory() === "Care worked" &&
      !(source ? $("#noWork").checked : $("#actualHours").valueAsNumber === 0);
  }
  for (const id of ["category","noWork","actualHours"]) $("#"+id)?.addEventListener("input",showAbsenceReason);
  showAbsenceReason();

  let proposedAttendance;
  if (source) {
    const updateHours = () => {
      const care = selectedCategory() === "Care worked";
      $("#noWorkRow").hidden = !care;
      const absent = care && $("#noWork").checked;
      $("#workedTimes").hidden = !care || absent;
      $("#actualHoursLabel").textContent = care ? "Shift hours worked" : selectedCategory()+" hours";
      $("#actualDates").hidden = !care || absent;
      $("#actualPremium").hidden = !care || absent;
      for (const id of timeIds.flat()) $("#"+id).disabled = !care || absent;
      if (split) $("#actualSecondDay").disabled=!care || absent || !$("#actStart2").value;
      if ($("#actualDay")) $("#actualDay").disabled=!care || absent || !timeIds.flat().some(id=>$("#"+id).value);
      try {
        proposedAttendance=projectActualAttendance(data,source,previous,readDraft());
        const worked=coverRanges(source,proposedAttendance);
        $("#actualDates").textContent=worked.length ? "Worked "+worked.map(interval=>
          short(dayOfMinute(interval[0]))+" "+dutyTime(interval)).join(" / ") : "No worked interval.";
        $("#actualHours").value=hours(proposedAttendance.minutes);
        $("#actualPremium").textContent=hours(proposedAttendance.weekend)+" weekend hours before training deductions.";
      } catch (error) {
        proposedAttendance=undefined;
        $("#actualPremium").hidden=false;
        $("#actualDates").textContent="";
        $("#actualHours").value="";
        $("#actualPremium").textContent=error.message;
      }
    };
    for (const id of ["category","noWork","actualDay","actualSecondDay",...timeIds.flat()])
      if ($("#"+id)) $("#"+id).oninput=updateHours;
    updateHours();
  }
  watchBookingLock(()=>attendanceLock(data,a.day,source,{current:previous,proposed:proposedAttendance}));
}
function openDeparture(id) {
  const shift = data.shifts.find((s) => s.id === id);
  const current=data.ledger.actuals.find(a=>a.id===id);
  const annualComponent=tab==="leave" && !!current?.pairedLeave;
  const actual=annualComponent ? current.pairedLeave.annual : current;
  const before = actual?.absence;
  const original=actual && Object.hasOwn(actual,"beforeDeparture") ? attendanceBeforeSickness(shift,actual) : actual;
  const suggestion=departureSuggestion(shift,original);
  const dates=suggestion.dates;
  const defaultDay=(before ? before.absenceDay : suggestion.day) ?? "";
  const hasDeparture=Number.isInteger(before?.cutoff);
  const initial=hasDeparture ? minuteOfDay(before.cutoff) : suggestion.minute;
  const category=before?.category ?? (leaveTypes.includes(actual?.category) ? actual.category : "Sick leave");
  function collect() {
    const absenceDay=$("#departureDay")?.value ? Number($("#departureDay").value) : null;
    if (!$("#leftTime").value) throw Error("Enter the time the person left.");
    const finish=minutes($("#leftTime").value);
    const {span,basis}=sicknessTiming(shift,original,finish,shift.parts.at(-1)[1],absenceDay,true);
    const {worked,leave}=absenceOutcome(shift,span,original,true,false,basis);
    return {type:"departure",id,absenceDay,finish,worked,leave,...(annualComponent ? {annualComponent:true} : {}),category:$("#leaveCat").value,
      reason:$("#departureReason").value,absenceReason:$("#absenceReason").value};
  }
  decisionForm(
    hasDeparture ? "Amend early departure" : leaveTypes.includes(actual?.category) ? "Record part-shift leave" : "Record early departure",
    esc(getPerson(shift.person).name) + " · " + short(shift.day),
    '<p class="badge-line">Rostered '+esc(shiftLabel(shift.kind,shift.day))+' · '+cardTime(ranges(shift),shift.day)+'</p>' +
      (dates.length>1 || suggestion.day!=null || defaultDay!==""
        ? select("Departure date","departureDay",[["","Use rostered times"],...dates.map(d=>[d,long(d)])],defaultDay) : "") +
      field("Time left", "leftTime", clock(initial), "time") +
      alphabeticalSelect("Leave after departure","leaveCat",(annualComponent ? ["Annual leave"] : leaveTypes.filter(c=>c!=="Sick leave" || category==="Sick leave")).map(c=>[c,c]),category) +
      '<div id="departureImpact" class="impact" aria-live="polite"></div>' +
      absenceReasonField(actual?.absenceReason) +
      field("Reason for correction (required)", "departureReason", hasDeparture ? actual.reason : ""),
    collect,
  );
  function preview() {
    const box=$("#departureImpact");
    try {
      const input=collect();
      const d=structuredClone(data);
      applyDecision(d,{...input,rev:d.ledger.rev,reason:input.reason || "Preview"},d.actor,"preview");
      const saved=d.ledger.actuals.find(a=>a.id===id);
      const {days,deficits}=shiftStaffingImpact(data,d,shift,shift);
      const warnings=deficits.filter(g=>g.day>=londonDay()).map(g=>
        short(g.day)+" "+gapTime(g)+" · "+g.have+" of "+g.need+" "+gapName(g));
      const staffing=warnings.length ? "Resulting cover gaps · "+warnings.join(" / ") :
        hasRoleTarget(d,assignedRole(d,shift),shift.person,days) ? "No new or worsened staffing shortfall." : "";
      box.className="impact"+(warnings.length ? " warn" : "");
      box.innerHTML='<strong>'+hours(saved.minutes)+' h worked · '+hours(saved.annualMinutes ?? input.leave)+' h '+esc(input.category.toLowerCase())+
        (annualComponent ? ' · '+hours(saved.absence.minutes)+' h sick leave' : '')+
        esc(creditNote(saved,shift))+'</strong>'+outcomeLines(shift,saved)+
        (staffing ? '<div>'+esc(staffing)+'</div>' : "");
    } catch (e) {
      box.className="impact warn";
      box.textContent=e.message;
    }
  }
  const period=attendanceLock(data,shift.day,shift);
  if (period) {
    $("#departureImpact").hidden=true;
    showDecisionLock(period);
    return;
  }
  const dateInput=$("#departureDay");
  if (dateInput) {
    if (!hasDeparture) followDepartureDate(shift,original,dateInput,$("#leftTime"));
    dateInput.oninput=preview;
  }
  $("#leftTime").oninput=$("#leaveCat").oninput=preview;
  preview();
}
function bookedTrainingDuration(session) {
  return session.credit%60===0 ? countLabel(session.credit/60,"hour","hours") : countLabel(session.credit,"minute","minutes");
}
function sessionTime(s) {
  return s.start == null
    ? bookedTrainingDuration(s) + " · direct entry"
    : clock(s.start) + "–" + clock(s.end);
}
function dateField(label,id,day) { return field(label,id,validDay(day) ? isoDay(day) : "","date","required"); }
function readDay(id) { return dayFromDateInput($("#"+id).valueAsNumber); }
const command = (text, attr, id, icon, style = "btn") =>
  '<button class="'+style+'" data-' +
  attr +
  '="' +
  esc(id) +
  '">' +
  I(icon) +
  esc(text) +
  "</button>";
const roleText = (id) => roleName(data, id);
let showArchived = false;
let directorySection = "members";
const directoryPath = () => directorySection === "agencies" ? "/agencies" : "/staff";
const directoryKey = () => (window.MaryAccess.sim ? "mh-preview" : "mh") + "-staff-section-" + signedIn.username;

function rememberDirectorySection(section) {
  directorySection = section;
  try { localStorage.setItem(directoryKey(), section); } catch {}
}
function restoreDirectorySection(path) {
  if (path === "/agencies") return rememberDirectorySection("agencies");
  try {
    if (localStorage.getItem(directoryKey()) === "agencies") directorySection = "agencies";
  } catch { /* Keep the default when browser storage is unavailable. */ }
}
function switchDirectorySection(section) {
  if (section === directorySection || !closePanel()) return;
  rememberDirectorySection(section);
  window.MaryAccess.replaceWeek(directoryPath(), week);
  content();
  $("#directoryTab-" + section).focus({preventScroll:true});
}
function directoryTab(key, label, icon) {
  const selected = key === directorySection;
  return '<button type="button" role="tab" id="directoryTab-'+key+'" data-directory-section="'+key+
    '" aria-selected="'+selected+'" aria-controls="directoryPanel-'+key+'" tabindex="'+(selected ? 0 : -1)+'">'+I(icon)+label+'</button>';
}
function staffList() {
  const agency = directorySection === "agencies";
  const search = agency ? '<label class="searchbox">'+I("search")+
    '<input id="agencySearch" type="search" aria-label="Search agencies and workers" placeholder="Find agency or worker" value="'+esc(agencySearch)+'"></label>'
    : staffSearchBox(staffSearch, true);
  const add = agency ? button("Add agency","addAgencyProfile","plus","btn primary")
    : button("Add staff member","addStaff","plus","btn primary");
  return '<section class="staff-directory" aria-labelledby="directoryTitle">'+
    tabTitleBar("Staff directory", add, "directoryTitle")+
    '<div class="directory-tools"><div class="directory-switch" role="tablist" aria-label="Staff directory">'+
    directoryTab("members","Staff members","people")+directoryTab("agencies","Agencies","building")+'</div>'+
    '<div class="directory-filters">'+search+'<label class="directory-archive"><input type="checkbox" id="'+
    (agency ? "includeArchivedAgencies" : "staffArchiveFilter")+'"'+((agency ? includeArchivedAgencies : showArchived) ? " checked" : "")+
    '> Include archived</label></div></div>'+
    '<div role="tabpanel" id="directoryPanel-members" aria-labelledby="directoryTab-members"'+
    (agency ? ' hidden>' : '><div id="staffRows">'+staffRows()+'</div>')+'</div>'+
    '<div role="tabpanel" id="directoryPanel-agencies" aria-labelledby="directoryTab-agencies"'+
    (agency ? '><div id="agencyDirectoryRows">'+agencyDirectoryRows()+'</div>' : ' hidden>')+'</div></section>';
}
function staffRows() {
  const matches = staffSearchMatcher(staffSearch);
  const labels = new Map(roleList(data).map(r=>[r.id,r]));
  const teams = new Map();
  for (const person of data.people) {
    if (!showArchived && isArchived(data, person.id)) continue;
    const role = roleOn(data, person, week * 7);
    if (!teams.has(role)) teams.set(role, {name:role, icon:"people", ...labels.get(role), people:[], total:0});
    const team = teams.get(role);
    team.total++;
    if (matches(staffSearchText(person)+" "+team.name)) team.people.push(person);
  }
  const cards = sortedDirectoryNames(teams.values()).filter(team=>team.people.length).map(team=>{
    const rows = team.people.sort(comparePlannerStaff).map(person=>{
      const archived = isArchived(data,person.id);
      const action = archived ? "Restore" : "Archive";
      return '<li>'+directoryPerson(person.name,person.name,archived,person.id)+
        '<div class="member-actions">'+directoryEditButton("profile",person.id)+
        '<button class="btn" data-archiveperson="'+esc(person.id)+'" aria-label="'+action+'" title="'+action+'">'+
        I(archived ? "refresh" : "archive")+'<span>'+action+'</span></button></div></li>';
    });
    return directoryGroup({name:team.name, icon:team.icon, label:"Staff members", count:directoryCount(rows.length,team.total),
      body:'<ul>'+rows.join("")+'</ul>'});
  }).join("");
  if (cards) return cards;
  const hint = staffSearch.trim() ? "Try another name, staff ID or role." : data.people.length ?
    "Select Include archived to see archived staff." : "Choose Add staff member to create a profile.";
  return '<div class="directory-empty" role="status">'+I(staffSearch.trim() ? "search" : "people")+
    '<strong>No matching staff.</strong><p>'+hint+'</p>'+(staffSearch.trim() ? '<button class="btn" data-clear-search="search">'+I("refresh")+'Clear search</button>' : '')+'</div>';
}
function profileRoleField(person,day,choice) {
  const effective=person && roleOn(data,person,day);
  const options=roleList(data).filter(r=>!r.archived || r.id===effective)
    .map(r=>[r.id,r.name+(r.archived ? " · Archived" : "")]);
  if (choice && !options.some(([id])=>id===choice)) {
    options.unshift(["","Choose an active role"]);
    return alphabeticalSelect("Role","staffRole",options,"");
  }
  return alphabeticalSelect("Role","staffRole",options,choice ?? effective);
}
function workingArrangementLinks(id,today) {
  const {active,upcoming,ended} = staffAgreementGroups(id,today);
  const counts = [];
  if (active.length) counts.push(active.length+" active now");
  if (upcoming.length) counts.push(upcoming.length+" upcoming");
  if (!counts.length && ended.length) counts.push(ended.length+" ended");
  const weekStart = dateLabel(week*7,{day:"numeric",month:"short",year:"numeric"});
  function row(key,title,icon,summary) {
    return '<button type="button" class="btn" data-'+key+'="'+esc(id)+'" aria-labelledby="'+key+'Title" aria-describedby="'+key+'Summary">'+
      '<span class="arrangement-icon">'+I(icon)+'</span><span class="arrangement-label"><b id="'+key+'Title">'+title+'</b>'+
      '<small id="'+key+'Summary">'+esc(summary)+'</small></span>'+I("right")+'</button>';
  }
  return '<section class="working-arrangements" aria-labelledby="arrangementsTitle"><h3 id="arrangementsTitle">Working arrangements</h3>'+
    row("contract","Contract hours","clock",hours(contractAt(data,id,week))+" h · Week of "+weekStart)+
    row("agreements","Flexible working agreements","file",counts.join(" · ") || "No agreements recorded")+'</section>';
}
function profileForm(id) {
  if(id)auditView("profile",id).catch(e=>toast(e.message));
  let chosenRole;
  const today = londonDay();
  const p = getPerson(id),
    m = data.ledger.profiles?.[id] || {};
  decisionForm(
    p ? "Edit profile" : "Add staff member",
    p ? esc(p.name) : "Staff directory",
    '<div class="directory-form">'+(p ? workingArrangementLinks(id,today) : "")+
      '<section class="directory-section"><h3>'+I("people")+'Personal details</h3>'+
      field("Name", "staffName", p?.name || "") +
      alphabeticalSelect("Sex", "staffSex",
        ["Not recorded", "Female", "Male", "Other"].map(x => [x, x]), m.sex || "Not recorded") +
      field("Email address (optional)", "staffEmail", m.email || "", "email") +
      field("Telephone number (optional)", "staffPhone", m.phone || "", "tel", 'maxlength="50"') +
      '</section><section class="directory-section"><h3>'+I("building")+'Employment</h3>' +
      profileRoleField(p,week*7) + (p ? dateField("Role effective from", "roleDay", week * 7) +
        settingsTimeline("Role timeline",staffRoleTimeline(data,p,today),today,{compact:true,earlierLabel:"Earlier role changes"}) : "") +
      field("Payroll reference", "payRef", m.payRef || "") +
      '</section>'+ (p ? "" : '<section class="directory-section"><h3>'+I("clock")+'Working arrangements</h3>'+
        numHours("Usual weekly contracted hours", "baseHours", 35)+
        '<p class="sub">After saving the profile, open Contract hours to set a repeating pattern or change a single week.</p></section>')+'</div>',
    () => ({
      type: "profile",
      person: id || null,
      name: $("#staffName").value,
      sex: $("#staffSex").value,
      email: $("#staffEmail").value,
      phone: $("#staffPhone").value,
      role: $("#staffRole").value,
      roleDay: ($("#roleDay") ? readDay("roleDay") : week*7),
      payRef: $("#payRef").value,
      contract: p ? undefined : contractInputMinutes($("#baseHours").value),
    }),
  );
  // Follow history while browsing dates, and retain an explicit choice while editing.
  drawer.querySelector(".drawer-main").addEventListener("change",({target})=>{
    if (target.id==="staffRole") chosenRole=target.value;
    if (target.id==="roleDay" && target.value)
      $("#staffRole").closest("label").outerHTML=profileRoleField(p,readDay("roleDay"),chosenRole);
  });
}
function manageRoles(focusId) {
  const roles = roleList(data);
  const active = roles.filter(role=>!role.archived);
  const archived = roles.filter(role=>role.archived);
  const row = role => '<button type="button" class="btn" data-editrole="'+esc(role.id)+'" aria-label="Edit '+esc(role.name)+'">'+
    '<span class="arrangement-icon">'+I(role.icon)+'</span><span class="arrangement-label">'+esc(role.name)+'</span>'+
    '<span class="role-edit">'+I("pencil")+'Edit</span></button>';
  const archivedSection = archived.length ? '<details class="role-list archived-role-list"'+
    (archived.some(role=>role.id===focusId) ? ' open' : '')+'><summary>Archived roles <span class="rolecount">'+archived.length+
    '</span></summary>'+archived.map(row).join("")+'</details>' : '';
  panel("Manage roles","Settings",
    '<section class="role-list" aria-labelledby="activeRolesHeading"><h3 id="activeRolesHeading">Active roles '+
    '<span class="rolecount">'+active.length+'</span></h3>'+
    (active.length ? active.map(row).join("") : '<p>No active roles.</p>')+'</section>'+archivedSection,
    button("Create role","newRole","plus","btn primary"));
  if (focusId !== undefined) {
    const target = focusId && drawer.querySelector('[data-editrole="'+CSS.escape(focusId)+'"]');
    (target || drawer.querySelector('[data-action="newRole"]')).focus();
  }
}
function roleIconPicker(selected) {
  const groups = Object.entries(roleIconGroups).map(([group,icons]) =>
    '<h3>'+esc(group)+'</h3><div class="role-icon-options">'+
    Object.entries(icons).map(([key,label]) =>
      '<label><input type="radio" name="roleIcon" value="'+key+'"'+(selected===key ? " checked" : "")+'>'+
      I(key)+'<span>'+esc(label)+'</span></label>').join("")+'</div>').join("");
  return '<fieldset class="role-icon-picker"><legend>Role icon</legend><details><summary>'+
    '<span id="currentRoleIcon">'+I(selected)+esc(roleIconLabels[selected])+'</span>'+I("down")+'</summary>'+
    groups+'</details></fieldset>';
}
function editRole(id) {
  const r = roleList(data).find((x) => x.id === id);
  decisionForm(
    r ? "Edit role" : "Create role",
    "Settings · Staff roles",
    field("Role name", "roleName", r?.name || "") +
      (r
        ? select(
            "Status",
            "roleStatus",
            [
              ["active", "Active"],
              ["archived", "Archived"],
            ],
            r.archived ? "archived" : "active",
          )
        : "") + roleIconPicker(r?.icon ?? "people"),
    () => ({
      type: "role",
      id,
      name: $("#roleName").value,
      icon: drawer.querySelector('[name="roleIcon"]:checked').value,
      archived: $("#roleStatus")?.value === "archived",
    }),
    command("Back to roles","backtoroles",id || "","left")+button("Save role","commitDecision","check","btn primary"),
  );
  drawer.querySelector(".role-icon-picker").onchange = ({target}) => {
    $("#currentRoleIcon").innerHTML = I(target.value)+esc(roleIconLabels[target.value]);
  };
}
function contractInputMinutes(value) {
  const text = value.trim();
  if (!/^(?:\d+(?:\.\d*)?|\.\d+)$/.test(text) || Number(text) > 168)
    throw Error("Enter weekly hours between 0 and 168, using decimals for part hours.");
  return wholeMinutesFromHours(Number(text));
}
function contractForm(id) {
  const drafts = new Map();
  const today = londonDay();
  function proposal() {
    const mode = $("#contractMode").value;
    const selected = weekOfDay(readDay("contractWeek"));
    if (!validWeek(selected)) throw Error("Choose a date in the contract week.");
    return {type:"contract", person:id, week:selected, once:mode !== "pattern",
      ...(mode === "restore" ? {removeOverride:true} : {pattern:$("#patternHours").value.split(",").map(contractInputMinutes)})};
  }
  decisionForm("Contract hours", esc(getPerson(id).name),
    '<div class="directory-form contract-form"><section class="directory-section">'+
    dateField("Week containing date", "contractWeek", week * 7) +
    '<div class="contract-saved" id="currentContract"></div>' +
    settingsTimeline("Contract hours timeline",contractHoursTimeline(data,id,today),today,{compact:true,earlierLabel:"Earlier contract changes"}) +
    '</section><section class="directory-section"><h3>'+I("pencil")+'Change hours</h3>'+
    select("Apply change to", "contractMode", [
      ["once", "One week only"], ["pattern", "Usual hours or repeating pattern"], ["restore", "Remove one-week override"]
    ], "once") + field('<span id="contractInputLabel">Hours this week</span>', "patternHours", "", "text", 'aria-describedby="contractHelp"') +
    '<p class="sub" id="contractHelp"></p></section><section class="directory-section contract-preview">'+
    '<h3>'+I("cal")+'Next four weeks after saving</h3><div id="contractPreview" aria-live="polite"></div></section></div>',
    proposal, decisionActions("Save hours","check"));
  const mode = $("#contractMode"), input = $("#patternHours"), preview = $("#contractPreview");
  function showPreview() {
    try {
      const edit = proposal();
      const changes = updatedContractChanges(data, edit);
      const projected = {...data, ledger:{...data.ledger, contractChanges:changes}};
      const weeks = [];
      for (let w = edit.week; w < edit.week + 4 && validWeek(w); w++) {
        const terms = contractTerms(projected, id, w);
        const saved = contractAt(data,id,w);
        weeks.push('<li><time datetime="'+isoDay(w*7)+'">'+short(w*7)+'</time><strong>'+hours(terms.minutes)+' h</strong>'+
          (saved!==terms.minutes ? '<small>Was '+hours(saved)+' h</small>' : '')+
          (terms.override ? '<small>One-week override</small>' : '')+'</li>');
      }
      preview.classList.remove("warn");
      preview.innerHTML = '<ul>'+weeks.join("")+'</ul>';
    } catch (err) {
      preview.classList.add("warn");
      preview.textContent = err.message;
    }
  }
  function refresh() {
    const selected = weekOfDay(readDay("contractWeek"));
    const terms = validWeek(selected) ? contractTerms(data,id,selected) : null;
    mode.querySelector('option[value="restore"]').disabled = !terms?.override;
    if (mode.value==="restore" && !terms?.override) mode.value="once";
    const once = mode.value === "once", restore = mode.value === "restore";
    input.closest("label").hidden = restore;
    input.inputMode = once ? "decimal" : "text";
    $("#contractInputLabel").textContent = once ? "Hours this week" : "Hours in weekly order";
    $("#contractHelp").textContent = restore ? "Restore the usual contract for the selected week." : once ?
      "Applies to the selected week only. Hours round to the nearest quarter hour." :
      "Enter one value for fixed hours, or a repeating sequence such as 36, 24. The sequence starts in the selected week. Hours round to the nearest quarter hour.";
    if (terms) {
      $("#currentContract").innerHTML = '<div><span>Saved contract</span><strong>'+hours(terms.minutes)+' h</strong></div>'+
        '<p>Week beginning '+long(selected*7)+'</p>'+
        (terms.override ? '<small>One-week override · usual '+hours(terms.usualMinutes)+' h</small>' : '')+
        (terms.values.length>1 ? '<small>Week '+(terms.offset+1)+' of '+terms.values.length+' in the pattern</small>' : '');
      input.value = drafts.get(mode.value) ?? (once ? hours(terms.minutes) :
        contractPatternAt(data, id, selected).map(hours).join(", "));
    } else {
      $("#currentContract").textContent = "";
    }
    showPreview();
  }
  input.oninput = () => { drafts.set(mode.value, input.value); showPreview(); };
  mode.onchange = $("#contractWeek").onchange = refresh;
  refresh();
}
const agreementDateFormat = new Intl.DateTimeFormat("en-GB",{day:"numeric",month:"short",year:"numeric",timeZone:"UTC"});
function agreementDetails(a) {
  const days = dayNames.filter((_,i)=>a.days.includes(i)), allDays = days.length===7;
  const limitedDays = !allDays && !a.selectedDaysOnly;
  const dayText = days.join(", ");
  let scope = "Any day";
  if (a.selectedDaysOnly) scope = allDays ? "Applies every day" : "Applies on "+dayText;
  else if (limitedDays) scope = days.length ? (a.firm ? "Roster only on " : "Prefers to work ")+dayText :
    (a.firm ? "No agreed working days" : "No preferred working days");
  const rows = [];
  function row(label,value) {
    rows.push('<div><dt>'+label+'</dt><dd>'+esc(value)+'</dd></div>');
  }
  if (!agreementAllowsAllKinds(a)) {
    const asOf = Math.max(a.from,Math.min(londonDay(),a.to));
    row(a.firm ? "Agreed shifts" : "Preferred shifts",a.kinds.map(id=>shiftLabel(id,asOf)).join(", ") || "None");
  }
  if (a.start!=null && a.end!=null)
    row("Working window",clock(a.start)+"–"+clock(a.end)+(a.end<=a.start ? " · Next day" : ""));
  else if (a.start!=null) row("Earliest start",clock(a.start));
  else if (a.end!=null) row("Latest finish",clock(a.end));
  const weekly = [];
  if (a.limit!=null) weekly.push(hours(a.limit)+" h");
  if (a.maxShifts!=null) weekly.push(countLabel(a.maxShifts,"shift","shifts"));
  if (weekly.length) row(a.selectedDaysOnly && !allDays ? "Weekly limits on selected days" : "Weekly limits",weekly.join(" · "));
  if (a.maxConsecutive!=null) row("Shift runs",countLabel(a.maxConsecutive,"consecutive shift","consecutive shifts")+" maximum");
  const outside = dayNames.filter(day=>!days.includes(day)).join(", ");
  let effect = a.firm ? "Scheduling outside these terms requires an override." : "Scheduling outside these preferences shows a warning.";
  if (limitedDays && !rows.length) effect = (a.firm ? "Override required on " : "Preference warning on ")+outside+".";
  if (!limitedDays && !rows.length) effect = "No shift, time or workload limits set.";
  const dates = agreementDateFormat.formatRange(dateAt(a.from),dateAt(a.to));
  return '<div class="agreement-card"><header><strong class="agreement-kind'+(a.firm ? ' firm' : '')+'">'+
    I(a.firm ? "shield" : "sprout")+(a.firm ? "Firm restriction" : "Preference")+'</strong><span>'+dates+'</span></header>'+
    '<h4>'+esc(scope)+'</h4>'+(rows.length ? '<dl>'+rows.join("")+'</dl>' : '')+
    '<p class="agreement-effect">'+esc(effect)+'</p>'+
    (a.notes ? '<details class="agreement-notes"><summary>Private notes</summary><p>'+esc(a.notes)+'</p></details>' : '')+'</div>';

}
function staffAgreementGroups(id,today) {
  const agreements = (data.ledger.agreements || []).filter(a => a.person === id);
  return {
    active: agreements.filter(a=>a.from<=today && today<=a.to).sort((a,b)=>a.to-b.to || a.from-b.from),
    upcoming: agreements.filter(a=>a.from>today).sort((a,b)=>a.from-b.from || a.to-b.to),
    ended: agreements.filter(a=>a.to<today).sort((a,b)=>b.to-a.to || b.from-a.from),
  };
}
function agreementList(id) {
  const {active,upcoming,ended} = staffAgreementGroups(id,londonDay());
  function group(title, entries, open) {
    if (!entries.length) return "";
    const rows = entries.map(a => '<div class="listitem">' + agreementDetails(a) + '<div class="actions">' +
      command("Edit", "agreement", id + "," + a.id, "pencil") +
      command("Delete", "deleteagreement", a.id, "trash") + '</div></div>').join("");
    return '<details class="agreement-group"'+(open ? ' open' : '')+'><summary><span>'+title+
      ' <small class="rolecount">'+entries.length+'</small></span>'+I("down")+'</summary>'+rows+'</details>';
  }
  panel(
    "Flexible working agreements",
    esc(getPerson(id).name),
    (active.length || upcoming.length || ended.length ? (active.length ? group("Active now",active,true) : '<p class="sub">No active agreements today.</p>') +
        group("Upcoming",upcoming,true) + group("Ended",ended,false) :
        "<p>No flexible working agreements recorded.</p>"),
    command("Add agreement", "agreement", id, "plus", "btn primary"),
  );
}
function confirmAgreementDeletion(key) {
  const agreement = data.ledger.agreements?.find(a => a.id === key);
  if (!agreement) return;
  const {person, id} = agreement, rev = data.ledger.rev;
  decisionForm("Delete agreement?", esc(getPerson(person).name),
    agreementDetails(agreement) + "<p>The planner will stop checking this rule. Existing shifts and published rotas are kept.</p>",
    () => ({type:"deleteAgreement",person,id,rev}),
    command("Cancel", "agreements", person, "x") + button("Delete agreement", "commitDecision", "trash", "btn danger"));
  showDecisionLock(lockedPeriod(data.ledger, agreement.from, agreement.to));
}
const dayNames = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
function ticks(name, items, chosen) {
  return items
    .map(
      ([v, t]) =>
        '<label class="attendee"><input type="checkbox" name="' +
        name +
        '" value="' +
        esc(v) +
        '" ' +
        (chosen.includes(v) ? "checked" : "") +
        "> " +
        esc(t) +
        "</label>",
    )
    .join("");
}
const tickValues = (name) =>
  [...drawer.querySelectorAll('[name="' + name + '"]:checked')].map(
    (el) => el.value,
  );
function agreementForm(id, key) {
  const a = (data.ledger.agreements || []).find((x) => x.id === key);
  const optTime = (k) => (a?.[k] != null ? clock(a[k]) : "");
  const allDays = dayNames.map((_, i) => i);
  const kinds = shiftKinds(data.ledger,a?.from ?? week*7);
  const scope = a?.selectedDaysOnly ? "selected" : a && a.days.length !== 7 ? "working" : "all";
  const scopeOptions = [["all","Any day"], ["working",'<span id="agreementWorkingLabel"></span>'], ["selected","Apply this rule only on these days"]];
  const hasShiftRule = a && (!agreementAllowsAllKinds(a) || a.start != null || a.end != null);
  const hasLimits = a && (a.limit != null || a.maxShifts != null || a.maxConsecutive != null);
  decisionForm(
    "Flexible working agreement",
    esc(getPerson(id).name),
    select(
      "Agreement type",
      "firm",
      [
        ["firm", "Firm restriction · override required"],
        ["prefer", "Preference · warning only"],
      ],
      a?.firm === false ? "prefer" : "firm",
    ) +
      '<div class="pair agreement-dates">' +
      dateField("From date", "agreeFrom", a?.from ?? week * 7) +
      dateField("Through date", "agreeTo", a?.to ?? week*7+6) + '</div>' +
      '<fieldset id="agreementDays"><legend>When does this apply?</legend>' +
      scopeOptions.map(([value,label]) => '<label class="attendee"><input type="radio" name="agreementScope" value="' +
        value + '"' + (scope === value ? ' checked' : '') + '> ' + label + '</label>').join('') +
      '<div id="agreementDaySelection"><div class="actions">' +
      ticks("ad", allDays.map(i => [i,dayNames[i]]), a?.days ?? allDays) +
      '</div><p class="sub" id="agreeScopeHelp"></p></div></fieldset>' +
      '<details class="agreement-section"' + (hasShiftRule ? ' open' : '') + '><summary>Shift types and times</summary>' +
      [false,true].map(fixed=>'<fieldset><legend>'+(fixed ? 'Locked shift types' : 'Agreed shift types')+'</legend><div class="actions">'+
        ticks("ak", kinds.filter(id=>isFixedShiftKind(id)===fixed).map(id=>[id,shiftChoiceLabel(id,a?.from ?? week*7)]),
          a && !agreementAllowsAllKinds(a) ? a.kinds : kinds)+'</div></fieldset>').join("")+
      '<div class="pair">' +
      field("Earliest start", "agreeStart", optTime("start"), "time") +
      field("Latest finish", "agreeEnd", optTime("end"), "time") +
      '</div></details>' +
      '<details class="agreement-section"' + (hasLimits ? ' open' : '') + '><summary>Weekly and consecutive limits</summary>' +
      '<p class="sub" id="weeklyLimitScope"></p><div class="pair">' +
      field("Hours per week", "agreeLimit", a?.limit != null ? hours(a.limit) : "",
        "number", 'min="0" max="168" step="any"') +
      field(
        "Shifts per week",
        "agreeMax",
        a?.maxShifts ?? "",
        "number", 'min="0" max="50" step="1"',
      ) +
      '</div>' + field("Maximum consecutive shifts", "agreeConsecutive", a?.maxConsecutive ?? "",
        "number", 'min="1" step="1"') +
      '<p class="sub">A run includes earlier shifts on any weekday, even across weeks. Two shifts starting on the same day count twice. A day with no shift starting breaks the run.</p></details>' +
      '<details class="agreement-section"' + (a?.notes ? ' open' : '') + '><summary>Private notes</summary>' +
      field("Private agreement notes", "agreeNotes", a?.notes || "", "text", 'maxlength="1000"') +
      '</details><button type="button" class="btn" id="reviewAgreement">' + I("shield") + 'Check existing shifts</button>' +
      '<div id="agreementReview" role="status"></div>',
    () => ({
      type: "agreement",
      id: key,
      person: id,
      firm: $("#firm").value === "firm",
      from: readDay("agreeFrom"),
      to: readDay("agreeTo"),
      selectedDaysOnly: chosenScope() === "selected",
      maxConsecutive: optionalLimit("agreeConsecutive"),
      days: chosenScope() === "all" ? allDays : tickValues("ad").map(Number),
      kinds: tickValues("ak"),
      start: $("#agreeStart").value ? minutes($("#agreeStart").value) : null,
      end: $("#agreeEnd").value ? minutes($("#agreeEnd").value) : null,
      limit: optionalLimit("agreeLimit", true),
      maxShifts: optionalLimit("agreeMax"),
      notes: $("#agreeNotes").value,
    }),
    command("Cancel", "agreements", id, "x") + button("Save", "commitDecision", "check", "btn primary"),
  );
  function optionalLimit(id, asHours = false) {
    const input = $("#" + id);
    if (!input.validity.valid) throw Error(input.labels[0].textContent + " · " + input.validationMessage);
    if (!input.value) return null;
    return asHours ? wholeMinutesFromHours(input.valueAsNumber) : input.valueAsNumber;
  }
  const review = $("#agreementReview");
  $("#reviewAgreement").onclick = () => {
    try {
      const edit = pendingDecision();
      const projected = {...data, shifts:data.shifts.filter(s => s.person === id),
        ledger:{...data.ledger, agreements:a ? [a] : []}};
      applyDecision(projected, {...edit, rev:data.ledger.rev}, data.actor, "preview");
      const conflicts = scheduledAgreementConflicts(projected);
      review.innerHTML = conflicts.length
        ? '<p>' + countLabel(conflicts.length, "affected assignment", "affected assignments") + '</p><ul>' +
          conflicts.slice(0,10).map(c => '<li>' + esc(c.text) + '</li>').join("") + '</ul>' +
          (conflicts.length > 10 ? '<p>Showing the first 10.</p>' : "")
        : "<p>No existing shifts conflict with this agreement.</p>";
    } catch (error) { review.textContent = error.message; }
  };
  drawer.querySelector(".drawer-main").addEventListener("input", () => review.replaceChildren());
  function chosenScope() {
    return drawer.querySelector('[name="agreementScope"]:checked').value;
  }
  function describeScope() {
    const scope = chosenScope();
    const firm = $("#firm").value === "firm";
    $("#agreementWorkingLabel").textContent = firm ? "Limit shifts to the selected days" : "Prefer shifts on the selected days";
    $("#agreementDaySelection").hidden = scope === "all";
    $("#agreeScopeHelp").textContent = scope === "selected" ? "Other weekdays can have their own rules." :
      firm ? "Shifts on other weekdays require a manager override." : "Shifts on other weekdays show a preference warning.";
    $("#weeklyLimitScope").textContent = scope === "selected" ?
      "Weekly limits count shifts starting on the selected weekdays within the agreement dates." :
      "Weekly limits count shifts across the whole Monday–Sunday week.";
  }
  $("#agreementDays").onchange = describeScope;
  $("#firm").onchange = describeScope;
  describeScope();
}
function outcomeLines(a, record) {
  if (!record) return "";
  if (record.review && record.absence?.category==="Sick leave") return '<span class="segment away">Review sickness times before signing payroll</span>';
  let pieces = [];
  if (record.absence) {
    const away=Object.values(record.pairedLeave ?? {single:record}).flatMap(part=>
      absentRanges(a,part).map(([s,e])=>({s,e,absent:true,category:part.absence.category})));
    pieces=away.concat(coverRanges(a,record).map(([s,e])=>({s,e,absent:false}))).sort((x,y)=>x.s-y.s);
  }
  else if (timingUnresolved(a, record))
    return '<span class="segment away">Attendance times unresolved · no confirmed cover</span>';
  else if (record.assumed) return "";
  else if (record.intervals && !record.wholeShiftAbsent && !leaveTypes.includes(record.category)) {
    if (record.intervals.length) return '<span class="segment at-work">Worked '+cardTime(record.intervals,a.day)+'</span>';
    return '<span class="segment away">No hours worked</span>';
  } else if (record.category === "Care worked" && record.minutes === 0)
    return '<span class="segment away">No hours worked</span>';
  else if (record.wholeShiftAbsent || leaveTypes.includes(record.category))
    pieces = (absenceDuties(a,record) ?? ranges(a)).map(([s, e]) => ({ s, e, absent: true }));
  else return "";
  return pieces.map(part=>{
    const cat=part.category ?? record.absence?.category ?? record.category;
    return (
        '<span class="segment ' +
        (part.absent ? (leaveStyles[cat] ? "leave-segment "+leaveStyles[cat][0] : "away") : "at-work") +
        '">' +
        (part.absent
          ? cat === "Sick leave"
            ? "Sick"
            : esc(cat)
          : record.pending
            ? "Planned"
            : record.minutes || record.absence?.span
              ? "Worked"
              : "No work recorded") +
        " " +
        cardTime([[part.s,part.e]],a.day,part.absent) +
        "</span>");
  }).join("");
}
function creditNote(record,shift) {
  const extraPaid=payCreditFor(data.ledger,shift)?.extraPaid ?? record?.extraPaid;
  return extraPaid ? " · "+hours(extraPaid)+" h exceptional paid credit retained" : "";
}
function sicknessForm(a, b, dutyDay=editorDutyDay) {
  const current=data.ledger.actuals.find(r=>r.id===a.id);
  const context=leaveBookingContext(a,current,"Sick leave",data.ledger.bookings || [],b);
  const original=current?.pairedLeave?.sick ?? current;
  const period=b ? bookingLockedPeriod(data,b.person,b.rows) : attendanceLock(data,a.day,a,{current:original});
  if (period) {
    panel("Sickness",esc(getPerson(a.person).name),lockBanner(period));
    return;
  }
  const legacy =
    !b &&
    original &&
    (original.absence?.category ?? original.category) === "Sick leave";
  const previous = legacy
    ? {
        absenceDay: original.absence?.absenceDay,
        start: original.absence?.cutoff ?? null,
        end: original.absence?.span?.[1] ?? (original.absence ? a.parts.at(-1)[1] : null),
        departure: !!original.absence,
      }
    : null;
  const existing = b?.rows[0] ?? previous,
    last = a.parts.at(-1)[1];
  const mode = existing
    ? existing.start === null
      ? "whole"
      : (existing.departure ?? (existing.end===last)) ? "left" : "part"
    : "whole";
  const bounded = () => {
    const m = $("#sickMode").value;
    return m === "whole"
      ? [null, null]
      : m === "left"
        ? [minutes($("#sickTime").value), last]
        : [minutes($("#sickTime").value), minutes($("#sickEnd").value)];
  };
  const prior=context.other ? context.original : b ? b.rows[0].original : legacy && Object.hasOwn(original,"beforeDeparture") ? attendanceBeforeSickness(a,original) : original;
  const suggestion=departureSuggestion(a,prior,dutyDay!==a.day ? dutyDay : undefined);
  const dates=suggestion.dates, middle=clock(suggestion.minute);
  const chosen=(existing ? existing.absenceDay : suggestion.day) ?? "";
  const selectedDay=()=>$("#sickDate").value!=="" && $("#sickMode").value!=="whole" ? Number($("#sickDate").value) : null;
  const record = () => {
    const [start, end] = bounded();
    const absenceDay=selectedDay();
    sicknessTiming(a,prior,start,end,absenceDay,$("#sickMode").value==="left");
    return {
      day: a.day,
      shift: a.id,
      ...(absenceDay!=null ? {absenceDay} : {}),
      departure: $("#sickMode").value==="left",
      start,
      end,
    };
  };
  decisionForm(
    b || legacy ? "Amend sickness" : "Record sickness",
    esc(getPerson(a.person).name) + " · Planned " + short(a.day),
    '<p class="badge-line">Planned ' +
      esc(shiftLabel(a.kind,a.day)) +
      " · " +
      a.parts.map((r) => r.map(clock).join("–")).join(" / ") +
      " · " +
      hours(quarter(a.credit)) +
      " h credited</p>" +
      select(
        "Sickness",
        "sickMode",
        [
          ["left", "Went home sick"],
          ["whole", "Whole shift sick"],
          ["part", "Other timed interval"],
        ],
        mode,
      ) +
      select("Absence starts on","sickDate",[["","Use planned shift times"],...dates.map(d=>[String(d),long(d)])],String(chosen)) +
      field(
        "Change time",
        "sickTime",
        existing && mode !== "whole"
          ? clock(existing.start)
          : middle,
        "time",
      ) +
      field(
        "Sickness finish",
        "sickEnd",
        existing?.end != null ? clock(existing.end) : clock(last),
        "time",
      ) +
      absenceReasonField(b ? b.absenceReason : legacy ? original.absenceReason : "") +
      '<div id="sickPreview" class="impact" aria-live="polite"></div>' +
      (b
        ? command(b.rows[0].original?.absence?.category === "Sick leave" ||
              b.rows[0].original?.category === "Sick leave"
              ? "Restore previous sickness"
              : "Cancel sickness", "cancelbooking", b.id, "unavailable")
        : legacy
          ? command("Cancel existing sickness", "clearlegacy", a.id, "unavailable")
          : ""),
    () => ({
      type: "booking",
      id: b?.id,
      person: a.person,
      category: "Sick leave",
      rows: [record()],
      absenceReason:$("#absenceReason").value,
    }),
  );
  const update = () => {
    const mode = $("#sickMode").value;
    $("#sickTime").parentElement.firstChild.textContent = mode==="left" ? "Went home at" : "Sickness began at";
    $("#sickDate").parentElement.hidden = mode === "whole";
    $("#sickTime").parentElement.hidden = mode === "whole";
    $("#sickEnd").parentElement.hidden = mode !== "part";
    try {
      const {span,basis}=sicknessTiming(a,prior,...bounded(),selectedDay(),mode==="left");
      const pay=absenceOutcome(a,span,prior,mode==="left",mode==="whole",basis);
      const proposed={category:"Care worked",minutes:pay.worked,intervals:pay.intervals,reconciledLeave:!!pay.intervals,
        roundedWorkInterval:!!pay.intervals?.length && !pay.worked,absence:{span,duties:pay.duties,category:"Sick leave"}};
      const paired=context.other && annualTimeOffWithSickness(a,proposed,absentRanges(a,context.other));
      $("#sickPreview").innerHTML = "<strong>"+hours(paired?.worked ?? pay.worked)+" h worked · "+hours(pay.leave)+" h sick"+
        (paired ? " · "+hours(paired.leave)+" h annual leave" : "")+"</strong>" +
        (mode!=="whole" ? "<p>Absence starts "+long(dayOfMinute(span[0]))+" at "+clock(span[0])+".</p>" : "") +
        (mode==="whole" && original?.intervals?.length ? "<p>Replaces recorded work "+original.intervals.map(r=>r.map(clock).join("–")).join(" / ")+" with zero care and zero floor cover.</p>" : "")+
        outcomeLines(a,paired ? {...proposed,intervals:paired.intervals,minutes:paired.worked,reconciledLeave:true,
          pairedLeave:{sick:proposed,annual:context.other}} : proposed)+creditNote(original,a);

    } catch (e) {
      $("#sickPreview").textContent = e.message;
    }
  };
  if (!existing) followDepartureDate(a,prior,$("#sickDate"),$("#sickTime"));
  for (const id of ["sickMode", "sickTime", "sickEnd","sickDate"])
    $("#" + id).oninput = update;
  update();

}
let leaveStaff = "",
  leaveScope = "week", leaveTypeFilter = "";
function leaveEntries(personIds, isInView, type="") {
  const entries = [];
  const records=workedEntries(data);
  for (const b of data.ledger.bookings || []) {
    if ((type && b.category!==type) || (personIds && !personIds.has(b.person))) continue;
    const allRows = datedLeaveRows(b,records);
    const rows = allRows
      .filter((r) => isInView(r.day))
      .slice()
      .sort((a, b) => a.day - b.day);
    if (rows.length)
      entries.push({
        name: getPerson(b.person).name, category:b.category, absenceReason:b.absenceReason, week:b.week, weekMinutes:b.weekMinutes, sickMinutes:b.sickMinutes,
        rows,
        booking: b.id, partial: rows.length < allRows.length,
        locked: bookingLockedPeriod(data,b.person,b.rows),
      });
  }
  for (const record of records.values()) {
    if (personIds && !personIds.has(record.person)) continue;
    for (const component of record.pairedLeave ? ["annual","sick"] : [null]) {
      const entry=recordedLeaveEntry(record,component);
      if (entry && (!type || type===entry.category) && isInView(entry.rows[0].day)) entries.push(entry);
    }
  }
  if (!type || type==="Sick leave") for (const person of data.people) {
    if (personIds && !personIds.has(person.id)) continue;
    if (!data.sessions.some(session=>{
      const saved=data.ledger.attendance[session.id+"-"+person.id];
      return saved?.sickInterval && isInView(attendanceFacts(session,saved).day);
    })) continue;
    recordedTrainingSickness(data,person.id,records,(session,day,leave)=>{
      if (!isInView(day)) return;
      const saved=data.ledger.attendance[session.id+"-"+person.id];
      entries.push({name:person.name,category:"Sick leave",rows:[{day,leave}],
        training:[session.id,person.id,day],course:attendanceTitle(session,saved,person.id),absenceReason:saved.absenceReason,
        locked:trainingLockedPeriods(data,session,person.id)[0]});
    });
  }
  entries.sort(
    (a, b) => a.rows[0].day - b.rows[0].day || a.name.localeCompare(b.name),
  );
  return entries;
}
function recordedLeaveEntry(attendance,component=attendance?.pairedLeave ? "annual" : null) {
  const record=component ? attendance?.pairedLeave?.[component] : attendance;
  if (!record || (record.booking && data.ledger.bookings?.some(b=>b.id===record.booking))) return;
  const category=record.absence?.category ?? record.category;
  if (!leaveTypes.includes(category)) return;
  const leave=component==="annual" ? attendance.annualMinutes : record.absence?.minutes ?? record.minutes;
  const shift=data.shifts.find(s=>s.id===record.id);
  const start=(shift ? absentRanges(shift,record) : absenceDuties(null,record))?.[0]?.[0] ?? record.absence?.span?.[0];
  const day=start==null ? record.day : dayOfMinute(start);
  return {
    name:getPerson(record.person).name, category, rows:[{day,leave}], record, shift, absenceReason:record.absenceReason,
    actual:record.id ?? "legacy:"+data.ledger.actuals.indexOf(attendance),
    component, sickBooking:component==="annual" && bookingFor(data,record.id,"Sick leave"),
    locked:attendanceLock(data,record.day,shift,{current:attendance}),
  };
}
function leaveMinutes(entry) {
  return entry.sickMinutes ?? entry.weekMinutes ?? entry.rows.reduce((sum,row)=>sum+quarter(row.leave),0);
}
function sicknessPeriodLabel(entry,showYear=false) {
  const format=day=>short(day)+(showYear ? " "+dateAt(day).getUTCFullYear() : "");
  const first=entry.rows[0].day,last=entry.rows.at(-1).day;
  return format(first)+(first===last ? "" : " – "+format(last))+" · "+hours(entry.sickMinutes)+" h";
}
function leaveDates(entry, showYear=false) {
  if (entry.sickMinutes!=null) return sicknessPeriodLabel(entry,showYear);
  const dayText = day => showYear ? short(day)+" "+dateAt(day).getUTCFullYear() : short(day);
  if (entry.week != null) return '<span>'+dayText(entry.week*7)+' – '+dayText(entry.week*7+6)+' · '+hours(entry.weekMinutes)+' h for the week</span>';
  const byDay = new Map();
  for (const row of entry.rows) byDay.set(row.day,(byDay.get(row.day) ?? 0)+quarter(row.leave));
  const days = [...byDay.keys()].sort((a,b)=>a-b);
  if (days.length===1) return dayText(days[0])+" · "+hours(byDay.get(days[0]))+" h";
  return '<details class="leave-days"><summary>'+dayText(days[0])+' – '+dayText(days.at(-1))+' · '+
    countLabel(days.length,"date","dates")+' · '+hours(leaveMinutes(entry))+' h</summary><ul>'+days.map(day=>'<li><span>'+dayText(day)+'</span><b>'+
      hours(byDay.get(day))+' h</b></li>').join("")+'</ul></details>';
}
function leaveActions(entry) {
  if (entry.training) return command("View training attendance","paytraining",JSON.stringify(entry.training),"book");
  if (entry.booking && !entry.locked) {
    return command("Amend booking","booking",entry.booking,"pencil")+command("Cancel booking","cancelbooking",entry.booking,"unavailable");
  }
  return entry.booking ? command("View booking","booking",entry.booking,"cal") : command("View recorded leave","recordedleave",JSON.stringify([entry.actual,entry.component]),"cal");
}
function leaveSymbol(category) {
  const [style,icon]=styleOf(category);
  return '<span class="leave-symbol '+style+'" aria-hidden="true">'+cardIcon(icon)+'</span>';
}
function leaveListItem(entry, personView=false, showCategory=true) {
  const title = personView ? entry.category : entry.name;
  return '<article class="listitem leave-item" aria-label="'+esc(entry.name+" · "+entry.category)+'">'+leaveSymbol(entry.category)+'<div class="leave-identity"><strong>'+esc(title)+
    '</strong>'+(!personView && showCategory ? '<span>'+esc(entry.category)+'</span>' : '')+'</div><div class="leave-when">'+
    leaveDates(entry,personView || leaveScope==="all")+
    (entry.sickMinutes!=null ? '<small>Sickness without a shift</small>' : '')+
    (entry.training ? '<small>Training · '+esc(entry.course)+(entry.rows[0].leave===0 ? ' · No additional sick hours' : '')+'</small>' : '')+
    (entry.actual ? '<small>'+(entry.shift ? "Recorded against shift" : "Recorded hours")+'</small>' : '')+
    (entry.partial ? '<small>Part of a longer booking</small>' : '')+
    (entry.locked ? '<small class="leave-locked">'+I("lock")+'Signed off</small>' : '')+
    '</div>'+
    (entry.absenceReason?.trim() ? '<div class="leave-reason"><span>'+I("lock")+'Absence reason<span class="visually-hidden"> · Managers only</span></span><p>'+esc(entry.absenceReason)+'</p></div>' : '')+
    '<div class="actions">'+leaveActions(entry)+'</div></article>';
}
function openRecordedLeave(key,component) {
  const attendance=workedEntries(data).get(key) ?? (key.startsWith("legacy:") && data.ledger.actuals[Number(key.slice(7))]);
  const entry=recordedLeaveEntry(attendance,component);
  if (!entry) return;
  const {record,shift,sickBooking}=entry;
  const duties=shift ? absentRanges(shift,record) : absenceDuties(null,record) ?? (record.absence?.span ? [record.absence.span] : []);
  let correction="";
  if (!entry.locked && record.id) {
    if (entry.category==="Sick leave" && shift?.status==="Confirmed")
      correction=command("Amend sickness","sickness",shift.id,"heart");
    else if (Number.isInteger(record.absence?.cutoff) && shift?.status==="Confirmed")
      correction=command("Amend early departure", "departure", record.id, "clock");
    else if (!sickBooking) correction=command("Amend recorded leave", "editleave", record.id, "pencil");
  }
  panel(esc(entry.category),esc(entry.name)+" · "+short(entry.rows[0].day),
    '<div class="directory-form leave-form"><section class="leave-impact recorded-leave"><strong>' +hours(quarter(entry.rows[0].leave))+' h recorded leave</strong>'+
    (shift ? '<p>'+esc(shiftLabel(shift.kind,shift.day))+'</p>' : "")+
    (duties.length ? '<p>Leave taken · '+cardTime(duties,entry.rows[0].day)+'</p>' : "")+'</section>'+
    noteDisplay(record.absenceReason,"Absence reason · managers only")+
    (entry.locked ? lockBanner(entry.locked) : sickBooking ? command("View linked sickness", "booking", sickBooking.id, "cal") : "")+'</div>',
    correction+(!entry.locked && shift && !sickBooking ? command("Correct worked hours on planner", "shiftattendance", record.id, "clock") : ""));
}
function leaveWindow() {
  const filter=bookingStaffFilter("leave",leaveStaff);
  const entries=leaveEntries(filter.ids,day=>inScope(day,leaveScope),leaveTypeFilter);
  const totals=new Map(leaveTypes.map(type=>[type,0]));
  for (const entry of entries) totals.set(entry.category,totals.get(entry.category)+leaveMinutes(entry));
  const total=[...totals.values()].reduce((sum,minutes)=>sum+minutes,0);
  const summary=summaryBar({
    tab:"leave", region:"Leave hours", sectionClass:"leave-rollup", totalClass:"leave-total",
    label:leaveTypeFilter || "Total leave", value:hours(total)+" h", context:scopeTitle(leaveScope),
    disclosure:!leaveTypeFilter && "Hours by type",
    metrics:leaveTypeFilter ? "" : [...totals].map(([category,minutes])=>summaryMetric(leaveSymbol(category),category,hours(minutes)+" h")).join("")
  });
  const locked=leaveScope==="week" && lockedPeriod(data.ledger,week*7);
  return managementHeader("Leave","Book leave","teamLeave","leave",leaveScope,leaveStaff,summary)+
    (locked ? lockBanner(locked) : '')+
    (entries.length ? '<div class="leave-list"><h3>Leave records <span>'+entries.length+'</span></h3>'+
      entries.map(e=>leaveListItem(e,false,!leaveTypeFilter)).join("")+'</div>' :
      '<div class="leave-empty">'+I("cal")+'<div><strong>No leave in this view</strong><p>'+
      (leaveTypeFilter ? 'No matching records for the selected staff and dates.' : leaveScope==="all" && !filter.ids ? 'Leave bookings, shift absences and sickness during training will appear here.' :
        'Try another staff member or change the date range.')+'</p>'+
      (leaveTypeFilter ? button("Show all leave types","allLeaveTypes","filter") : leaveScope!=="all" ? button("Show all dates","allLeaveDates","cal") : '')+'</div></div>')+'</div>';
}
function teamLeave() {
  if (!closePanel()) return;
  const start=person=>{
    if (leaveTypeFilter==="Sick leave") sicknessSourceForm(person,week*7);
    else leaveForm(person,null,null,leaveTypeFilter || "Annual leave");
  };
  if (leaveStaff && !isArchived(data,leaveStaff)) {
    start(leaveStaff);
    return;
  }
  panel("Book leave","Leave",'<div class="directory-form leave-form"><section class="directory-section">'+
    staffSelect("chooseLeaveStaff",activeStaff(),"",{choices:[["","Choose a staff member"]]})+
    '<p class="sub">Choose whose leave you want to record.</p></section></div>',
    button("Cancel","close","x"));
  $("#chooseLeaveStaff").onchange = e=>{ if (e.target.value) start(e.target.value); };
  $("#chooseLeaveStaff").focus();
}
function leaveHome(id) {
  const entries=leaveEntries(new Set([id]),()=>true);
  panel("Leave",esc(getPerson(id).name),'<div class="leave-history">'+(entries.map(e=>leaveListItem(e,true)).join("") ||
    '<p>No leave recorded for this staff member.</p>')+'</div>',
    isArchived(data,id) ? "" : command("Book leave","newleave",id,"plus","btn primary"));
}
function openShiftSickness(shift,day) {
  const booking=bookingFor(data,shift.id,"Sick leave");
  if (booking) openBooking(booking);
  else sicknessForm(shift,undefined,day);
}
function sicknessSourceForm(person,initial) {
  panel("Record sickness",esc(getPerson(person).name),
    '<div class="directory-form leave-form"><section class="directory-section">'+dateField("Date of absence","sicknessDay",initial)+
    '<div id="sicknessSources" class="leave-sources" aria-live="polite"></div></section>'+
    '<section id="unrosteredSource" class="directory-section"></section></div>',
    command("Change leave type","newleave",person,"cal"));
  const refresh=()=>{
    const day=readDay("sicknessDay");
    const choices=[];
    if (validDay(day)) {
      for (const shift of data.shifts) {
        if (shift.person!==person || shift.status!=="Confirmed") continue;
        const actual=data.ledger.actuals.find(r=>r.id===shift.id);
        const duty=leaveDutyOn(shift,actual,day);
        if (!duty.length) continue;
        choices.push(command(shiftLabel(shift.kind,shift.day)+" · "+cardTime(duty,day),"sourcesickness",JSON.stringify([shift.id,day]),"heart"));
      }
      for (const session of data.sessions) {
        const saved=data.ledger.attendance[session.id+"-"+person];
        if (!session.people.includes(person) && !saved) continue;
        const facts=attendanceFacts(session,saved);
        if (facts.day!==day) continue;
        choices.push(command(attendanceTitle(session,saved,person)+" · "+sessionTime(facts.event),"sicktraining",JSON.stringify([session.id,person,day]),"book"));
      }
    }
    const existing=validDay(day) && sickPeriodOn(data,person,day);
    $("#sicknessSources").innerHTML=choices.length ? '<h3>Booked shifts and training</h3>'+choices.join("") :
      '<p class="sub">'+(validDay(day) ? 'No shifts or training booked on this date.' : 'Choose a valid date.')+'</p>';
    const unrostered=$("#unrosteredSource");
    unrostered.hidden=!validDay(day);
    unrostered.innerHTML=existing ? '<h3>Sickness already recorded</h3><p>'+sicknessPeriodLabel(existing,true)+'</p>'+
      command("View recorded sickness","booking",existing.id,"heart") :
      '<h3>Unrostered dates</h3><p class="sub">Record one day or a longer period of sickness.</p>'+
      command("Record sickness without a shift","sickperiod",JSON.stringify([person,day]),"heart");
  };
  $("#sicknessDay").oninput=refresh;
  refresh();
}
function sicknessPeriodForm(person,initial,booking) {
  const saved=new Map();
  const originalEnd=booking?.rows.at(-1).day ?? initial;
  const key=(from,to)=>from+"/"+to;
  if (booking) saved.set(key(initial,originalEnd),hours(booking.sickMinutes));
  const selected=()=>sicknessWeeks(readDay("periodSickFrom"),readDay("periodSickTo"));
  decisionForm(booking ? "Amend sickness without a shift" : "Record sickness without a shift",esc(getPerson(person).name),
    '<div class="directory-form leave-form"><section class="directory-section"><h3>'+I("cal")+'Absence dates</h3>'+
    '<div class="pair">'+dateField("From","periodSickFrom",initial)+dateField("Last day off sick","periodSickTo",originalEnd)+'</div></section>'+
    '<section class="directory-section"><h3>'+I("clock")+'Sick hours</h3><p class="sub">Check the hours for each week. Enter 0 for dates with no sick hours.</p>'+
    '<div id="periodSickWeeks"></div><p class="sub" id="periodSickSummary" aria-live="polite"></p></section>'+
    absenceReasonField(booking?.absenceReason)+'</div>',
    ()=>{
      const weeks=selected();
      const credits=weeks.map(({week})=>{
        const field=$("#periodSickHours"+week);
        if (!field.validity.valid) throw Error("Check the sick hours for the week of "+short(week*7)+".");
        return {week,minutes:wholeMinutesFromHours(field.valueAsNumber)};
      });
      return {type:"booking",category:"Sick leave",person,id:booking?.id,absenceReason:$("#absenceReason").value,
        sicknessPeriod:{from:readDay("periodSickFrom"),to:readDay("periodSickTo"),credits}};
    },decisionActions(booking ? "Save changes" : "Record sickness","check"));
  const refresh=()=>{
    const weeks=selected();
    const fullWeeks=weeks.filter(w=>w.to-w.from===6);
    const fields=weeks.map(({week,from,to})=>{
      const complete=to-from===6;
      const contracted=hours(contractAt(data,person,week));
      const amount=saved.get(key(from,to)) ?? (complete ? contracted : "");
      const label=short(from)+(to===from ? "" : " – "+short(to));
      return '<label class="sick-week-row"><span><b>'+label+'</b><small>'+
        (complete ? 'Contracted · '+contracted+' h' : 'Partial week · enter hours missed')+
        '</small></span><span class="sick-week-amount"><input type="number" id="periodSickHours'+week+
        '" value="'+esc(amount)+'" required min="0" step="0.25" max="'+((to-from+1)*24)+'">h</span></label>';
    });
    if (fullWeeks.length>3) {
      const first=weeks.indexOf(fullWeeks[0]);
      const full=fields.splice(first,fullWeeks.length);
      fields.splice(first,0,'<details class="pay-disclosure"><summary>Review '+full.length+' full weeks</summary>'+full.join("")+'</details>');
    }
    $("#periodSickWeeks").innerHTML=fields.join("");
    const summary=()=>{
      if (!weeks.length) {
        $("#periodSickSummary").textContent="Choose dates in order, up to 366 days at a time.";
        return;
      }
      const inputs=weeks.map(({week})=>$("#periodSickHours"+week));
      const total=inputs.every(el=>el.validity.valid) ? hours(inputs.reduce((sum,el)=>sum+wholeMinutesFromHours(el.valueAsNumber),0))+" h sick leave. " : "";
      $("#periodSickSummary").textContent=total+(weeks.length>1 ? "Each week can be amended separately in Leave." : "");
    };
    for (const {week,from,to} of weeks) {
      const input=$("#periodSickHours"+week);
      input.oninput=()=>{saved.set(key(from,to),input.value);summary();};
    }
    summary();
  };
  $("#periodSickFrom").onchange=()=>{
    if (readDay("periodSickFrom")>readDay("periodSickTo")) $("#periodSickTo").value=$("#periodSickFrom").value;
    refresh();
  };
  $("#periodSickTo").onchange=refresh;
  refresh();
  watchBookingLock(()=>{
    const weeks=selected();
    return (booking && bookingLockedPeriod(data,person,booking.rows)) ||
      (weeks.length ? lockedPeriod(data.ledger,weeks[0].from,weeks.at(-1).to) : null);
  });
}
function leaveForm(id, booking, shift, defaultType="Annual leave") {
  if (tab!=="leave") openRecordWorkspace("leave",shift?.day ?? booking?.rows[0]?.day ?? week*7,id);
  const personShifts=data.shifts.filter(s=>s.person===id && s.status==="Confirmed");
  const actuals=new Map(data.ledger.actuals.map(a=>[a.id,a]));
  const contextFor=s=>leaveBookingContext(s,actuals.get(s.id),
    booking?.category ?? $("#leaveType")?.value ?? defaultType,data.ledger.bookings || [],booking);
  const originalFor=s=>contextFor(s).original;
  const onDate=(s,day)=>s.person===id && s.status==="Confirmed" && leaveDutyOn(s,originalFor(s),day).length>0;
  const initial = booking?.rows[0]?.day ?? (shift ? actualGridDay(shift,originalFor(shift)) : week*7);
  let displayed = booking ? structuredClone(booking.rows) : [];
  if (booking && booking.week == null) {
    for (const row of displayed) {
      if (row.shift) continue;
      if (row.creditShift) {
        const linked=data.shifts.find(s=>s.id===row.creditShift);
        row.useDutyTimes=linked && onDate(linked,row.day);
        continue;
      }
      const matches=personShifts.filter(s=>onDate(s,row.day));
      if (matches.length===1) {
        row.useDutyTimes=true;
        if (booking.category==="Annual leave") { row.creditShift=matches[0].id; row.choice="work"; }
        else row.shift=matches[0].id;
      }
    }
  }
  const assignmentFor = r => bookingRowShift(data,id,r);
  const category = () => booking?.category ?? $("#leaveType").value;
  decisionForm(
    booking ? "Amend "+booking.category.toLowerCase() : "Book leave",
    esc(getPerson(id).name),
    '<div class="directory-form leave-form"><section class="directory-section leave-setup">'+
    (booking ? "" : alphabeticalSelect("Leave type","leaveType",leaveTypes.map(t=>[t,t]),defaultType)) +
    (booking ? "" : select("Booking period","leaveDateMode",[["week","Whole week"],["dates","Individual dates or range"]],shift ? "dates" : "week")) +
    '<div id="leaveDateRange" class="leave-period">'+ (booking
      ? '<div class="leave-add-date">'+dateField("Add another date", "extraLeaveDay", initial) + '<button class="btn" id="appendLeaveDay">' + I("plus") + 'Add date</button></div>'
      : '<div class="pair">' + dateField("From", "leaveFrom", initial) + dateField("To", "leaveTo", initial) + '</div>') +
    '</div><div class="leave-period" id="leaveWeekRange">'+
      dateField("Week containing", "leaveWeekStart", weekOfDay(initial)*7) +
      '<p class="week-leave-range" id="leaveWeekSummary"></p>' +
      field("Leave hours for the week","weekHours","","number",'min="0" max="168" step="0.25"') +
      '<p class="sub" id="contractHint"></p><div id="weekShiftOptions" hidden>'+
      '<p id="weekShiftSummary"></p><label class="attendee" id="keepShiftsField"><input type="checkbox" id="keepWeekShifts"> Keep existing shifts on the rota</label></div></div>' +
      '<p class="sub" id="unpaidLeaveHint" hidden>These hours record time off and reduce cover. They earn no pay or overtime.</p></section><div id="leaveRows"></div><div class="leave-private">' + absenceReasonField(booking?.absenceReason) + '</div>' +
      (booking ? command("Cancel booking", "cancelbooking", booking.id, "unavailable") : "")+'</div>',
    () => ({type:"booking",id:booking?.id,person:id,category:category(),absenceReason:$("#absenceReason").value,
      ...(weekly() ? {week:weekOfDay(readDay("leaveWeekStart")),weekMinutes:enteredMinutes("weekHours"),
        keepShifts:category()==="Annual leave" && $("#keepWeekShifts").checked} : {rows:collect()})}),
    decisionActions(booking ? "Save changes" : "Book leave","check"),
  );
  const collect = () => {
    const rows = displayed.flatMap((r, i) => {
      if (!$("#inc" + i).checked) return [];
      const a = assignmentFor(r);
      const mode = $("#leaveChoice"+i)?.value;
      if (a && category()==="Annual leave" && !mode) throw Error("Choose time off or work with annual leave for "+short(r.day)+".");
      const alongside = !a || (category()==="Annual leave" && mode==="work");
      const start = a && !alongside ? minutes($("#ls" + i).value) : null,
        end = a && !alongside ? minutes($("#le" + i).value) : null;
      if (a && !alongside) timeOffFor(a,r,start,end);
      const leave = enteredMinutes("lh" + i);
      if (!Number.isInteger(leave))
        throw Error(
          "Enter leave hours for " + short(r.day) + " or untick that date.",
        );
      return [
        {
          day: r.day,
          shift: alongside ? null : a.id,
          ...(alongside && (a || r.creditShift) ? {creditShift:a?.id ?? r.creditShift} : {}),
          ...(a && !alongside && r.useDutyTimes ? {useDutyTimes:true} : {}),
          start, end,
          leave,
        },
      ];
    });
    if (!rows.length) throw Error("Include at least one leave date before saving.");
    return rows;
  };
  const savedRows = new Map();
  const key = r => r.day+":"+(r.shift || r.creditShift || "");
  function rememberRows() {
    displayed.forEach((r,i) => {
      const values = {};
      for (const prefix of ["inc","leaveChoice","ls","le","lh"]) {
        const el = $("#"+prefix+i);
        if (el) values[prefix] = el.type === "checkbox" ? el.checked : el.value;
      }
      if (Object.keys(values).length) savedRows.set(key(r),values);
    });
  }
  function timeOffFor(a,r,start,end) {
    const {original,other}=contextFor(a);
    const {span,basis}=individualLeaveTiming(a,original,r.day,start,end,!!r.useDutyTimes);
    const pay=absenceOutcome(a,span,original,false,false,basis);
    return other ? annualTimeOffWithSickness(a,other,pay.duties) : pay;
  }
  function rowsForDay(day) {
    const assignments=personShifts.filter(s=>onDate(s,day));
    if (!assignments.length) return [{day,shift:null}];
    return assignments.filter(s=>!displayed.some(r=>(r.shift || r.creditShift)===s.id))
      .map(s=>({day,shift:s.id,useDutyTimes:true,skip:shift && s.id!==shift.id}));
  }
  const weekly = () => booking ? booking.week != null : $("#leaveDateMode").value === "week";
  let shownWeek, hoursEdited=false, keepEdited=false;
  $("#weekHours").oninput=()=>{ hoursEdited=true; };
  function weekFields() {
    const selected = weekOfDay(readDay("leaveWeekStart"));
    const valid = validWeek(selected);
    $("#leaveWeekSummary").textContent = valid ? long(selected*7)+" – "+long(selected*7+6) : "Select a date in the week.";
    if (!valid) { $("#weekShiftOptions").hidden=true; return; }
    const contract = contractAt(data,id,selected);
    if (shownWeek !== selected) {
      if (!hoursEdited) $("#weekHours").value = hours(booking?.week === selected ? booking.weekMinutes : contract);
      if (!keepEdited) $("#keepWeekShifts").checked = !!booking?.keepShifts;
      shownWeek = selected;
    }
    $("#contractHint").textContent = hours(contract)+" contracted hours this week.";
    const shifts = weekLeaveDuties(data,id,selected,booking);
    const kept = category()==="Annual leave" && $("#keepWeekShifts").checked;
    $("#weekShiftOptions").hidden = false;
    $("#keepShiftsField").hidden = category()!=="Annual leave" || (!shifts.length && !booking);
    $("#weekShiftSummary").textContent = !shifts.length ? "0 booked shifts this week." : kept ? "The existing shifts and leave hours will both count towards payroll." :
      countLabel(shifts.length,"booked shift","booked shifts")+" will be marked as time off.";
  }
  const redraw = () => {
    $("#unpaidLeaveHint").hidden=!unpaidLeaveTypes.includes(category());
    $("#leaveWeekRange").hidden = !weekly();
    $("#leaveDateRange").hidden = $("#leaveRows").hidden = weekly();
    if (weekly()) { weekFields(); return; }
    if (!booking) {
      rememberRows();
      displayed = [];
      const span = [readDay("leaveFrom"),readDay("leaveTo")];
      if (!span.every(Number.isInteger) || span[1]<span[0] || span[1]-span[0]>=366) {
        $("#leaveRows").textContent = !span.every(Number.isInteger) ? "Enter both dates to see the leave hours." : span[1]<span[0] ? "The end date must be on or after the start date." : "Choose a range of up to 366 days.";
        return;
      }
      for (let day=span[0];day<=span[1];day++) displayed.push(...rowsForDay(day));
    }
    $("#leaveRows").innerHTML =
      displayed
        .map((r, i) => {
          const a = assignmentFor(r);
          const duty=a && (r.useDutyTimes ? leaveDutyOn(a,originalFor(a),r.day) : ranges(a));
          const sick=a && contextFor(a).other;
          const available=sick && duty.flatMap(slot=>clipIntervals(coverRanges(a,sick),slot));
          const suggested=available?.[0];
          return (
            '<fieldset><legend><label><input type="checkbox" id="inc' +
            i +
            '" '+(a ? 'aria-describedby="leaveDuty'+i+'" ' : '')+
            (r.skip ? "" : "checked") + "> " + long(r.day) + '</label></legend>' +
            (a ? '<p class="leave-duty" id="leaveDuty'+i+'">'+esc(shiftLabel(a.kind,a.day))+" · "+duty.map(dutyTime).join(" / ")+'</p>' : '')+
            '<div class="leave-day-body">'+(a
              ? (sick ? '<p class="sub">Sick leave already recorded · '+cardTime(absentRanges(a,sick),a.day)+'</p>' : '') +
                (category()==="Annual leave" ? select("What happens to this shift?","leaveChoice"+i,
                  [["","Choose what happens to the shift"],["off","Take time off for the leave hours"],["work","Leave hours only · keep existing shift"]],
                  r.choice ?? (r.creditShift ? "work" : booking && r.key ? "off" : "")) : "") +
                '<p class="sub" id="leaveEffect'+i+'"></p><div class="pair" id="leaveTimes'+i+'">' +
                field(
                  "Leave starts",
                  "ls" + i,
                  clock(r.start ?? suggested?.[0] ?? duty[0][0]),
                  "time",
                ) +
                field(
                  "Leave ends",
                  "le" + i,
                  clock(r.end ?? suggested?.[1] ?? duty.at(-1)[1]),
                  "time",
                ) +
                "</div>"
              : '<p class="sub">No linked shift. Enter the leave hours for this date or untick it.</p>') +
            numHours(
              "Leave hours",
              "lh" + i,
              r.leave != null ? hours(quarter(r.leave)) : a ? hours(quarter(intervalMinutes(duty))) : "",
            ) +
            "</div></fieldset>"
          );
        })
        .join("") ||
      '<p class="err">Finish must be on or after the start date.</p>';
    displayed.forEach((r, i) => {
      for (const [prefix, value] of Object.entries(
        savedRows.get(key(r)) || {},
      )) {
        const el = $("#" + prefix + i);
        if (el) el[el.type === "checkbox" ? "checked" : "value"] = value;
      }
      const include=$("#inc"+i);
      const body=include.closest("fieldset").querySelector(".leave-day-body");
      const showIncluded=()=>{ body.hidden=!include.checked; };
      include.onchange=showIncluded;
      showIncluded();
      const a = assignmentFor(r);
      if (!a) return;
      const choice = $("#leaveChoice"+i);
      const toggle = () => {
        const mode = choice?.value ?? "off";
        $("#leaveTimes"+i).hidden = mode !== "off";
        $("#lh"+i).readOnly = mode === "off";
        if (mode === "off") recalc();
        else $("#leaveEffect"+i).textContent = mode==="work"
          ? "Adds annual leave hours to payroll and keeps the recorded work and sickness times."
          : "Choose how to apply the leave before saving.";
      };
      const recalc = () => {
        const effect=$("#leaveEffect"+i);
        try {
          const pay=timeOffFor(a,r,minutes($("#ls"+i).value),minutes($("#le"+i).value));
          const remaining=pay.intervals;
          $("#lh"+i).value=hours(pay.leave);
          effect.textContent=remaining ? "Recorded work remaining: "+
            (remaining.map(([lo,hi])=>clock(lo)+"–"+clock(hi)).join(", ") || "none")+
            " · "+hours(pay.leave)+" h leave." : "Leave replaces work for the selected times.";
          const firstOff=pay.duties[0];
          const leaveDay=firstOff && dayOfMinute(firstOff[0]);
          if (leaveDay!=null && leaveDay!==r.day) effect.textContent+=" Leave begins "+short(leaveDay)+".";
        } catch(error) {
          $("#lh"+i).value="";
          effect.textContent=error.message;
        }
      };
      if (choice) choice.onchange=toggle;
      toggle();
      $("#ls" + i).oninput = recalc;
      $("#le" + i).oninput = recalc;
    });
  };
  if (booking) {
    const append = span => {
      if (!span || !span.every(Number.isInteger)) return;
      const existing = new Set(displayed.map(r=>r.day));
      rememberRows();
      for (let day=span[0];day<=span[1];day++)
        if (!existing.has(day)) displayed.push(...rowsForDay(day));
      if (displayed.every(r=>existing.has(r.day))) toast("Those dates are already in this booking.");
      displayed.sort((a,b)=>a.day-b.day);
      redraw();
    };
    $("#appendLeaveDay").onclick=()=>{ const day=readDay("extraLeaveDay"); append([day,day]); };
  }
  if (!booking) $("#leaveDateMode").onchange = redraw;
  $("#leaveWeekStart").onchange = weekFields;
  $("#keepWeekShifts").onchange = ()=>{ keepEdited=true; weekFields(); };
  if (!booking) {
    $("#leaveType").onchange=event=>{
      if (category()!=="Sick leave") return redraw();
      event.stopPropagation();
      const day=readDay(weekly() ? "leaveWeekStart" : "leaveFrom");
      closePanel(true);
      if (shift) return openShiftSickness(shift,initial);
      sicknessSourceForm(id,validDay(day) ? day : initial);
    };
    $("#leaveFrom").onchange = () => {
      if (readDay("leaveFrom") > readDay("leaveTo"))
        $("#leaveTo").value = $("#leaveFrom").value;
      redraw();
    };
    $("#leaveTo").onchange = redraw;
  }
  redraw();
  watchBookingLock(()=>{
    const existing=booking?.rows ?? [];
    const week=weekOfDay(readDay("leaveWeekStart"));
    const selected=weekly()
      ? validWeek(week) ? weekBookingRows(data,id,week,category()==="Annual leave" && $("#keepWeekShifts").checked,booking) : []
      : displayed.filter((row,i)=>$("#inc"+i)?.checked);
    return bookingLockedPeriod(data,id,[...existing,...selected]);
  });
}
function openBooking(b) {
  const target=b.category==="Sick leave" && b.sickMinutes==null ? "rota" : "leave";
  if (tab!==target) {
    const day=target==="leave" ? datedLeaveRows(b,workedEntries(data))[0].day : b.rows[0].day;
    openRecordWorkspace(target,day,b.person);
  }
  const period = bookingLockedPeriod(data,b.person,b.rows);
  if (period) {
    const rows=datedLeaveRows(b,workedEntries(data));
    panel(esc(b.category),esc(getPerson(b.person).name),'<div class="directory-form leave-form"><div class="leave-impact">'+leaveDates({...b,rows},true)+'</div>'+
      noteDisplay(b.absenceReason,"Absence reason · managers only")+lockBanner(period)+'</div>');
    return;
  }
  if (b.sickMinutes!=null) sicknessPeriodForm(b.person,b.rows[0].day,b);
  else if (b.category === "Sick leave")
    sicknessForm(
      data.shifts.find((s) => s.id === b.rows[0].shift),
      b,
    );
  else leaveForm(b.person, b);
}
function cancelBooking(b) {
  if (bookingLockedPeriod(data,b.person,b.rows)) return openBooking(b);
  const rows=datedLeaveRows(b,workedEntries(data));
  const restoresWork=b.rows.some(r=>r.shift);
  const effect=b.sickMinutes!=null ? "Cancelling makes these dates available again and removes their recorded sick hours." : restoresWork ? "Cancelling the booking restores the previous attendance for each shift booked off." :
    b.week!=null ? "Cancelling clears the full week of leave from the planner and removes the weekly leave hours from payroll." :
    unpaidLeaveTypes.includes(b.category) ? "Cancelling removes this unpaid absence from Leave and Payroll." :
    "Only the leave credit is removed.";
  decisionForm(
    "Cancel "+b.category.toLowerCase()+"?",esc(getPerson(b.person).name),
    '<div class="directory-form leave-form"><section class="leave-impact"><h3>'+I("cal")+'Leave to remove</h3>'+
    (b.sickMinutes==null && b.week==null && rows.length===1 ? short(rows[0].day)+' ('+hours(quarter(rows[0].leave))+' h)' : leaveDates({...b,rows},true))+
    '</section><p>'+effect+'</p></div>',
    () => ({ type: "booking", id: b.id, rows: [] }),
    decisionActions("Cancel booking", "unavailable", "btn danger", "Keep booking"),
  );
}
document.addEventListener("click", (ev) => {
  const b = ev.target.closest("button");
  if (!b) return;
  const k = b.dataset,
    lookup = (id) => (data.ledger.bookings || []).find((b) => b.id === id);
  const routes = {
    clearlegacy: () =>
      decisionForm(
        "Cancel existing sickness",
        "Attendance correction",
        (Object.hasOwn(data.ledger.actuals.find(r=>r.id===k.clearlegacy) || {}, "beforeDeparture")
          ? "<p>Cancelling restores the attendance that applied before this sickness was recorded and keeps the latest exceptional-pay decision.</p>"
          : "<p>Cancelling restores the planned shift hours. This older record has no saved copy of the previous attendance. Check the worked hours on the planner and any exceptional credit in Payroll.</p>") +
          field("Correction reason", "clearReason", ""),
        () => ({
          type: "clearSickness",
          id: k.clearlegacy,
          reason: $("#clearReason").value,
        }),
        decisionActions("Cancel sickness", "unavailable", "btn danger", "Keep record"),
      ),
    archiveperson: () => {
      const id = k.archiveperson, archived = !isArchived(data,id);
      decisionForm(archived ? "Archive staff member" : "Restore staff member",esc(getPerson(id).name),
        decisionNotice(archived ? "archive" : "refresh", archived ?
          "This hides the staff member from new bookings and deactivates their linked login. Their existing shifts, leave, training and payroll records are retained." :
          "This makes the staff member available for new bookings. You can reactivate their login separately in Accounts."),
        () => ({type:"archiveStaff",person:id,archived}),
        archived ? decisionActions("Archive staff member", "archive", "btn danger") :
          decisionActions("Restore staff member", "refresh"));
    },
    profile: () => profileForm(k.profile),
    contract: () => contractForm(k.contract),
    shiftnote: () => shiftNoteForm(k.shiftnote),
    withdrawapproval: () => openOverrideWithdrawal(k.withdrawapproval),
    agreements: () => agreementList(k.agreements),
    deleteagreement: () => confirmAgreementDeletion(k.deleteagreement),
    agreement: () => agreementForm(...k.agreement.split(",")),
    deleteshifttype: () => confirmShiftTypeDeletion(k.deleteshifttype),
    editshifttype: () => shiftTypeForm(k.editshifttype),
    editrole: () => editRole(k.editrole),
    backtoroles: () => manageRoles(k.backtoroles),
    sickperiod: () => sicknessPeriodForm(...JSON.parse(k.sickperiod)),
    sourcesickness: () => {
      const [id,day]=JSON.parse(k.sourcesickness);
      openShiftSickness(data.shifts.find(s=>s.id===id),day);
    },
    sickness: () => openShiftSickness(data.shifts.find(s=>s.id===k.sickness)),
    leave: () => { openRecordWorkspace("leave",week*7,k.leave); leaveHome(k.leave); },
    shiftleave: () => {const a=data.shifts.find(s=>s.id===k.shiftleave); leaveForm(a.person,null,a);},
    newleave: () => leaveForm(k.newleave),
    recordedleave: () => openRecordedLeave(...JSON.parse(k.recordedleave)),
    booking: () => openBooking(lookup(k.booking)),
    cancelbooking: () => cancelBooking(lookup(k.cancelbooking)),
  };
  const action = Object.keys(routes).find((x) => Object.hasOwn(k, x));
  if (action) {
    if (closePanel()) routes[action]();
    return;
  }
  if (k.action === "manageRoles") manageRoles();
  if (k.action === "newRole") editRole();
  if (k.action === "addStaff") profileForm();
});

installStaffPickers();
installCardStatuses();
start();
setInterval(() => {
  if (data && tab !== "settings" && lastCheckDay!==undefined && lastCheckDay!==londonDay() && !dirty()) {
    if (active==="day") closePanel(true);
    render(true);
  }
},30000);
