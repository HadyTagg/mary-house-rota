import {shiftName, weekShiftNames} from "./shift-names.js";
import {uiIcon, setButtonLabel} from "./ui-icons.js";
import {installCardStatuses, plannerCard, trainingCard, cardLine, detailSection, detailTimeline, cardKey, plannerLegend, styleOf} from "./planner-card.js";
import {londonDay, dateLabel, dayFromDateInput, isoDay, validWeek, weekFromQuery, weekOfDay, clock} from "./rota-time.js";
import {renderAuditScreen} from "./audit-screen.js";
import {comparePlannerStaff, installStaffPickers, staffSearchMatcher} from "./staff-picker.js";
installStaffPickers();
installCardStatuses();
const A = window.MaryAccess,
  main = document.querySelector("#main"),
  mast = document.querySelector("#mast");
const safe = (s) =>
  String(s ?? "").replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ],
  );
const dollar = (s) => document.querySelector(s);
let me,
  listing,
  filter = "",
  search = "",
  collapsed = new Set(),
  request = 0;
const param = new URLSearchParams(
  A.sim ? window.MARY_SIM.search() : location.search,
).get("week");
let week = weekFromQuery(param),
  directory;
function header() {
  A.header(mast,me,week,A.path()==="/audit" ? "audit" : A.path()==="/accounts" ? "settings" : "planner");
}
function login(reset = false) {
  A.pageTitle(reset ? "Set your password" : "Sign in");
  if (reset) header();
  else mast.replaceChildren();
  main.innerHTML =
    (reset ? '<section class="login-card"><header class="window-head"><h1>Set your password</h1></header><div>' :
      '<section class="login-card access-card"><div class="access-banner"><div class="brand">' +
      A.brandIdentity + '</div></div><div class="access-form"><h1>Sign in to the rota</h1>') +
    '<p class="sub">' +
    (reset
      ? "Choose a personal password of at least 12 characters."
      : "Use your individual account for Mary House, Hastings.") +
    '</p><form id="loginForm">' +
    (reset
      ? ""
      : '<label class="field">Username<input name="username" id="username" autocomplete="username" autocapitalize="none" spellcheck="false" required></label>') +
    '<label class="field">' +
    (reset ? "New password" : "Password") +
    '<input name="password" id="password" type="password" autocomplete="' +
    (reset ? "new-password" : "current-password") +
    '" required ' +
    (reset ? 'minlength="12"' : "") +
    '></label><p class="err" role="alert" id="formError"></p><button class="btn primary">' +
    uiIcon(reset ? "check" : "enter") + (reset ? "Save password" : "Sign in") +
    "</button></form>" +
    (A.sim
      ? '<p class="demo-note">Simulated login · fictional accounts only.<br>Manager: <b>rowan.ellis</b> / <b>Rowan-Demo-26</b></p>'
      : '<p class="sub">For a password reset, contact a rota manager.</p>') +
    "</div></section>";
  dollar("#loginForm").onsubmit = async (e) => {
    e.preventDefault();
    const btn = e.target.querySelector("button");
    btn.disabled = true;
    try {
      await A.call(
        reset ? "password" : "login",
        reset
          ? { password: dollar("#password").value }
          : {
              username: dollar("#username").value,
              password: dollar("#password").value,
            },
      );
      A.sync();
      me = await A.call("me");
      route();
    } catch (err) {
      dollar("#formError").textContent = err.message;
      dollar("#password").value = "";
      btn.disabled = false;
      dollar("#password").focus();
    }
  };
}
function publishedCard(entry,day) {
  const {kind,time,headline,note,shiftNote,coverDetails}=entry;
  const date=dateLabel(day,{weekday:"short",day:"numeric",month:"short"});
  if (kind==="Training") return A.withPlannerNote(trainingCard({...entry,date}),safe(shiftNote));
  const [style,icon]=styleOf(kind);
  const markers=[];
  if (coverDetails?.training) markers.push(["book","Training affects cover",coverDetails.trainingMinutes]);
  if (coverDetails?.unavailable && kind!=="Unavailable") markers.push(["unavailable","Unavailable",coverDetails.unavailableMinutes]);
  const duty=entry.dutyDetail;
  const details=cardLine(date)+(duty ?
    detailTimeline("Published duty",duty.rows)+
    (duty.requested ? cardLine("Cover requested") : "")+
    (duty.assignment ? detailSection("Assignment",cardLine(duty.assignment)) : "") :
    (time ? detailSection(kind==="Unavailable" ? "Unavailable" : "Published duty",cardLine(time)) : ""));
  const card=plannerCard({style:"published-card "+style,title:shiftName(listing,kind,day),icon,markers,
    iconMinutes:kind==="Unavailable" ? entry.minutes ?? coverDetails?.unavailableMinutes : undefined,
    time:headline || time || date,periodCount:entry.periodCount,summary:note,details});
  return A.withPlannerNote(card,safe(shiftNote));
}
function grid() {
  if (!listing?.published)
    return '<p class="empty-published">'+uiIcon("cal")+'<span>This week’s planner hasn’t been published yet.</span></p>';
  const matches = staffSearchMatcher(search);
  const groups = listing.groups
    .map(g => ({
      ...g,
      staff: g.staff.filter(
        (p) =>
          (!filter || g.role === filter) &&
          matches(p.name),
      ).sort((a,b)=>Number(!!a.agency)-Number(!!b.agency) || comparePlannerStaff(a,b)),
    }))
    .filter((g) => g.staff.length);
  const today=londonDay();
  const cols = Array.from({ length: 7 }, (_, i) => week * 7 + i);
  return (
    '<div class="scroller" role="region" tabindex="0" aria-label="Published weekly rota"><table aria-label="Weekly staff rota"><colgroup><col class="staffcol">' +
    cols.map(() => "<col>").join("") +
    '</colgroup><thead><tr><th scope="col" class="first">Staff member</th>' +
    cols
      .map(
        (d, i) =>
          '<th scope="col"'+(d===today ? ' aria-current="date"' : '')+' class="' +
          (i > 4 ? "weekend" : "") +
          '"><span class="dow">' +
          dateLabel(d, { weekday: "short" }) +
          '</span><span class="daynum">' +
          dateLabel(d, { day: "numeric" }) +
          "</span></th>",
      )
      .join("") +
    "</tr></thead><tbody>" +
    groups
      .map(
        (g) =>
          '<tr class="role-row"><td class="first"><button class="gline" data-collapse="' +
          safe(g.role) +
          '" aria-expanded="' +
          !collapsed.has(g.role) +
          '">' +
          uiIcon(collapsed.has(g.role) ? "right" : "down") +
          uiIcon(g.icon ?? "people") + safe(g.role) +
          ' <span class="rolecount">' +
          g.staff.length +
          '</span></button></td><td colspan="7"></td></tr>' +
          (collapsed.has(g.role)
            ? ""
            : g.staff
                .map(
                  (p) =>
                    '<tr class="personrow"><th scope="row" class="first"><span class="person"><span class="initials">' +
                    safe(
                      p.name
                        .split(/\s+/)
                        .map((n) => n[0])
                        .join(""),
                    ) +
                    "</span>" +
                    safe(p.name) + (p.self ? " · You" : "") +
                    "</span></th>" +
                    p.days
                      .map(
                        (cell, i) =>
                          '<td class="' +
                          (i > 4 ? "weekend" : "") +
                          '">' +
                          (cell
                            .map(entry=>publishedCard(entry,cols[i]))
                            .join("") || '<span class="empty">–</span>') +
                          "</td>",
                      )
                      .join("") +
                    "</tr>",
                )
                .join("")),
      )
      .join("") +
    "</tbody></table>" +
    (!groups.length ? '<div class="no-match">'+(filter || search ? 'No matching staff <button class="btn" id="clearPlannerFilters">'+uiIcon("refresh")+'Clear filters</button>' : "No staff in this published week.")+'</div>' : "") +
    '</div>'+plannerLegend(
      ["Early", "Late", "Long day", "Night", ...Object.keys(listing.shiftLabels ?? {}).filter(id=>id.startsWith("shift-"))]
        .sort((a,b)=>shiftName(listing,a,week*7).localeCompare(shiftName(listing,b,week*7),"en-GB",{sensitivity:"base",numeric:true}))
        .flatMap(kind => weekShiftNames(listing,kind,week).map(name => cardKey(styleOf(kind)[1],name)))
        .join("") +
      cardKey("book","Training") + cardKey("unavailable","Unavailable")
    )
  );
}
async function planner() {
  A.pageTitle("Published planner");
  const turn = ++request,
    current = week;
  header();
  const title =
    dateLabel(current * 7, { day: "numeric", month: "short" }) +
    " – " +
    dateLabel(current * 7 + 6, { day: "numeric", month: "short", year: "numeric" });
  if (!dollar("#plannerBoard")) {
    main.innerHTML =
      '<div class="intro published-intro"><div><div class="headingline"><h1>Weekly rota</h1></div>' +
      '<div class="sub rota-meta"><span>Mary House, Hastings</span><span id="publicationBadge"></span></div>' + A.weekNavigation(current, title) +
      '</div></div><section class="board" id="plannerBoard"></section>';
    function changeWeek(chosen) {
      if (chosen !== week) {
        week = chosen;
        filter = "";
        collapsed.clear();
      }
      planner().catch(fail);
    }
    dollar("#jumpWeek").onchange = e => {
      const chosen = weekOfDay(dayFromDateInput(e.target.valueAsNumber));
      if (!validWeek(chosen)) { e.target.value = isoDay(week * 7); return; }
      changeWeek(chosen);
    };
    dollar("#prev").onclick = () => changeWeek(week - 1);
    dollar("#next").onclick = () => changeWeek(week + 1);
  }
  listing = null;
  dollar("#newIssue")?.remove();
  dollar("#prev").disabled = !validWeek(current - 1);
  dollar("#next").disabled = !validWeek(current + 1);
  A.replaceWeek("/planner", current);
  dollar("#jumpWeek").value = isoDay(current * 7);
  dollar(".week-range").textContent = title;
  dollar("#publicationBadge").replaceChildren();
  const board = dollar("#plannerBoard");
  board.innerHTML = '<p role="status">Loading published week…</p>';
  let output;
  try {
    output = await A.call("planner?week=" + current + "&layout=compact");
  } catch (error) {
    if (turn === request) {
      board.innerHTML = '<p role="status"></p><button class="btn">' + uiIcon("refresh") + 'Retry week</button>';
      board.querySelector("p").textContent = error.message;
      board.querySelector("button").onclick = () => planner().catch(fail);
    }
    return;
  }
  if (turn !== request) return;
  listing = output;
  if (!listing.groups?.some(group=>group.role===filter)) filter="";
  dollar("#publicationBadge").innerHTML = listing.published
    ? '<span class="pill published-status">'+uiIcon("check")+'Published · v'+listing.version+'</span>'
    : '<span class="pill draft">Unpublished</span>';
  board.innerHTML =
    (listing.published
      ? '<div class="toolbar planner-toolbar"><div class="filters"><label class="searchbox">' + uiIcon("search") + '<input type="search" id="find" aria-label="Find staff by name" placeholder="Find staff" value="' +
        safe(search) +
        '"></label><label class="ctrl"><select id="role" aria-label="Role filter"><option value="">All roles</option>' +
        [...listing.groups].sort((a,b) => a.role.localeCompare(b.role, "en-GB", {sensitivity:"base"}))
          .map(
            (g) =>
              "<option " +
              (g.role === filter ? "selected" : "") +
              ">" +
              safe(g.role) +
              "</option>",
          )
          .join("") +
        "</select></label></div>" + A.plannerFullscreenButton + "</div>"
      : "") +
    '<div id="publishedGrid">' +
    grid() +
    "</div>";
  if (dollar("#find")) {
    dollar("#find").oninput = (e) => {
      search = e.target.value;
      dollar("#publishedGrid").innerHTML = grid();
    };
    dollar("#role").onchange = (e) => {
      filter = e.target.value;
      dollar("#publishedGrid").innerHTML = grid();
    };
  }
}
function fail(e) {
  A.leavePlannerFullscreen();
  if (!main.isConnected) return;
  main.innerHTML = '<section class="login-card"><header class="window-head"><h1>Unable to load this page</h1></header>'+
    '<p role="alert">'+safe(e.message)+'</p><button class="btn" id="retryPage">'+uiIcon("refresh")+'Try again</button></section>';
  dollar("#retryPage").onclick = () => A.go(A.path()+"?week="+week);
}
document.addEventListener("click", (e) => {
  if (e.target.closest("#clearPlannerFilters")) {
    filter=search="";
    dollar("#role").value=dollar("#find").value="";
    dollar("#publishedGrid").innerHTML=grid();
    dollar("#find").focus();
    return;
  }
  const b = e.target.closest("[data-collapse]");
  if (b) {
    const k = b.dataset.collapse;
    const board = dollar("#publishedGrid");
    const {scrollTop, scrollLeft} = board.querySelector(".scroller");
    if (!collapsed.delete(k)) collapsed.add(k);
    board.innerHTML = grid();
    board.querySelector(".scroller").scrollTo(scrollLeft, scrollTop);
    board.querySelector('[data-collapse="' + CSS.escape(k) + '"]').focus({preventScroll:true});
  }
});
let accountSearch="";
async function accounts(message = "", returnTo) {
  A.pageTitle("Accounts");
  directory = await A.call("accounts");
  header();
  const rows = directory.accounts.map((account,index)=>{
    const status = !account.active ? "Deactivated" : account.pending ? "Awaiting password" :
      account.temporary ? "Temporary password" : "Active";
    return '<li class="listitem"><button type="button" class="account-row" data-account="'+index+
      '" aria-label="Manage '+safe(account.name)+'" aria-describedby="account-details-'+index+'"><span class="arrangement-icon">'+uiIcon(account.access==="Manager" ? "shield" : "people")+
      '</span><span class="arrangement-label"><strong>'+safe(account.name)+'</strong><small id="account-details-'+index+'">'+safe(account.username)+
      ' · '+safe(account.access)+' · '+status+'</small></span><span class="account-action">'+uiIcon("sliders")+'Manage</span></button></li>';
  });
  main.innerHTML =
    '<header class="martha-page-header"><h1>Accounts</h1><p>Manage individual sign-ins and access levels.</p></header>'+
    (message ? '<p class="impact" role="status">'+safe(message)+'</p>' : '')+
    '<section class="account-directory board"><div class="account-heading"><h2>Staff accounts <span class="rolecount">'+rows.length+
    '</span></h2><button class="btn primary" id="create">'+uiIcon("plus")+'Create account</button></div>'+
    (rows.length > 1 ? '<div class="account-tools"><label class="searchbox">'+uiIcon("search")+
      '<input type="search" id="accountSearch" aria-label="Find an account by name or username" placeholder="Find name or username"></label>'+
      '<output id="accountMatches" for="accountSearch"></output></div>' : '')+
    '<ul>'+rows.join("")+'</ul></section>';
  const search = dollar("#accountSearch");
  if (search) {
    const buttons = [...main.querySelectorAll("[data-account]")];
    const apply = () => {
      accountSearch=search.value;
      const matches=staffSearchMatcher(accountSearch);
      let shown=0;
      for (const button of buttons) {
        const account=directory.accounts[Number(button.dataset.account)];
        const visible=matches(account.name+" "+account.username);
        button.parentElement.hidden=!visible;
        if (visible) shown++;
      }
      dollar("#accountMatches").textContent=accountSearch.trim() ? (shown ? shown+" of "+buttons.length : "No matching accounts") : "";
    };
    search.value=accountSearch;
    search.oninput=apply;
    apply();
  }
  dollar("#create").onclick = () => accountForm(null);
  main
    .querySelectorAll("[data-account]")
    .forEach(
      (b) =>
        (b.onclick = () =>
          accountForm(directory.accounts[Number(b.dataset.account)])),
    );
  if (returnTo !== undefined) {
    const index = directory.accounts.findIndex(account=>account.username===returnTo);
    (dollar('[data-account="'+index+'"]') || dollar("#create")).focus();
  }
}
function accountForm(a) {
  A.pageTitle(a ? "Manage account" : "Create account");
  main.innerHTML =
    '<section class="login-card"><header class="window-head"><div class="eyebrow">Account management</div><h1 tabindex="-1">' +
    (a ? safe(a.name) : "Create an account") +
    '</h1></header><form id="settings">' +
    (a
      ? '<p class="account-username">Username <strong>' + safe(a.username) + "</strong></p>"
      : '<label class="field">Staff profile<select id="person" data-staff-picker aria-haspopup="dialog" required>' +
        [...directory.people].sort(comparePlannerStaff)
          .map(
            (p) =>
              '<option value="' +
              safe(p.id) +
              '">' +
              safe(p.name) +
              "</option>",
          )
          .join("") +
        '</select></label><label class="field">Username<input id="newName" required></label>') +
    '<label class="field">Application access<select id="level"><option>Staff</option><option ' +
    (a?.access === "Manager" ? "selected" : "") +
    ">Manager</option></select></label>" +
    (a
      ? '<label class="attendee"><input type="checkbox" id="enabled" ' +
        (a.active ? "checked" : "") +
        "> Active account</label>"
      : '<p class="sub">' +
        (directory.people.length
          ? "A temporary password will be shown once."
          : "Every existing profile has an account. Add the person under Staff first.") +
        "</p>") +
    '<p class="err" id="formError" role="alert"></p>'+
    (a ? '<button type="button" class="btn" id="reset">'+uiIcon("unlock")+'Issue temporary password</button>' : "")+
    '<div class="window-actions"><button type="button" class="btn" id="cancel">'+uiIcon("x")+'Cancel</button>'+
    '<button type="submit" class="btn primary"'+(!a && !directory.people.length ? " disabled" : "")+'>'+
    uiIcon(a ? "check" : "plus")+(a ? "Save changes" : "Create account")+'</button></div></form></section>';
  main.querySelector("h1").focus();
  const submit = async (action) => {
    const buttons = main.querySelectorAll("button");
    buttons.forEach((b) => (b.disabled = true));
    try {
      const r = await A.call("accounts", {
        action,
        username: a?.username ?? dollar("#newName").value,
        person: dollar("#person")?.value,
        access: dollar("#level").value,
        active: dollar("#enabled")?.checked ?? true,
      });
      if (r.temporaryPassword) {
        main.innerHTML =
          '<section class="login-card"><header class="window-head"><h1 tabindex="-1">Temporary password</h1></header><p>Give this to <strong>' +
          safe(r.username) +
          '</strong>. It expires in 24 hours. They will choose their own password at sign-in.</p><p class="credential">' +
          safe(r.temporaryPassword) +
          '</p><button class="btn" id="done">' + uiIcon("check") + 'Done</button></section>';
        main.querySelector("h1").focus();
        dollar("#done").onclick = () => A.go("/accounts?week="+week);
      } else if (a?.username === me.username) A.go("/");
      else {
        A.sync();
        await accounts("Account updated.",a?.username);
      }
    } catch (e) {
      if (dollar("#formError")) dollar("#formError").textContent = e.message;
      buttons.forEach((b) => (b.disabled = false));
    }
  };
  dollar("#settings").onsubmit = (e) => {
    e.preventDefault();
    submit(a ? "access" : "create");
  };
  if (a) dollar("#reset").onclick = () => submit("reset");
  dollar("#cancel").onclick = () => accounts("",a?.username ?? null).catch(fail);
}
function route() {
  if (me.temporary) {
    A.monitor(me);
    login(true);
    return;
  }
  A.monitor(me);
  const path = A.path();
  const weekQuery = param === null ? "" : "?week=" + week;
  if (path === "/audit" && me.access === "Manager") { header(); renderAuditScreen(main,A,safe).catch(fail); return; }
  if (path === "/accounts" && me.access === "Manager") { accounts().catch(fail); return; }
  if (path !== "/planner") {
    let destination = "/planner";
    if (me.access === "Manager") {
      if (path === "/") destination = "/manager";
      else if (Object.hasOwn(A.managerTabs,path)) destination = path;
    }
    A.go(destination + weekQuery);
    return;
  }
  planner().catch(fail);
}
(async () => {
  try {
    me = await A.call("me");
    route();
  } catch (e) {
    if (e.status === 401) {
      me = null;
      login();
    } else fail(e);
  }
})();

let freshnessCheck = false;
async function checkPublishedVersion() {
  if (
    !listing ||
    !me ||
    A.path() !== "/planner" ||
    document.hidden ||
    freshnessCheck
  )
    return;
  const shown = listing;
  freshnessCheck = true;
  try {
    const next = await A.call("planner-version?week=" + shown.week);
    if (
      shown !== listing ||
      week !== shown.week ||
      !next.published ||
      next.version === shown.version ||
      dollar("#newIssue")
    )
      return;
    const notice = document.createElement("div");
    notice.className = "impact";
    notice.id = "newIssue";
    notice.setAttribute("role", "status");
    notice.innerHTML =
      'A newer planner has been issued. <button class="btn">' + uiIcon("refresh") + 'Load published week</button>';
    dollar("#plannerBoard").before(notice);
    notice.querySelector("button").onclick = () => planner().catch(fail);
  } catch {
  } finally {
    freshnessCheck = false;
  }
}
window.addEventListener("focus", checkPublishedVersion);
setInterval(checkPublishedVersion, 10000);
