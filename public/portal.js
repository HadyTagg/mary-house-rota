import {shiftName, weekShiftNames} from "./shift-names.js";
import {uiIcon, setButtonLabel} from "./ui-icons.js";
import {installCardStatuses, plannerCard, trainingCard, cardLine, detailSection, detailTimeline, cardKey, styleOf} from "./planner-card.js";
import {dateLabel, dayFromDateInput, isoDay, validWeek, weekFromQuery, weekOfDay, clock} from "./rota-time.js";
import {auditCsv} from "./audit-csv.js";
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
    return '<p class="empty-published">This week’s planner hasn’t been published yet.</p>';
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
  const cols = Array.from({ length: 7 }, (_, i) => week * 7 + i);
  return (
    '<div class="scroller" tabindex="0" aria-label="Weekly rota"><table aria-label="Weekly staff rota"><colgroup><col class="staffcol">' +
    cols.map(() => "<col>").join("") +
    '</colgroup><thead><tr><th scope="col" class="first">Staff member</th>' +
    cols
      .map(
        (d, i) =>
          '<th scope="col" class="' +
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
          safe(g.role) +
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
    (!groups.length ? '<p class="no-match">No matching staff</p>' : "") +
    '</div><div class="legend">' +
    ["Early", "Late", "Long day", "Night", ...Object.keys(listing.shiftLabels ?? {}).filter(id=>id.startsWith("shift-"))]
      .sort((a,b)=>shiftName(listing,a,week*7).localeCompare(shiftName(listing,b,week*7),"en-GB",{sensitivity:"base",numeric:true}))
      .flatMap(kind => weekShiftNames(listing,kind,week).map(name => cardKey(styleOf(kind)[1],name)))
      .join("") +
    cardKey("book","Training") + cardKey("unavailable","Unavailable") +
    "</div>"
  );
}
async function planner() {
  const turn = ++request,
    current = week;
  header();
  const title =
    dateLabel(current * 7, { day: "numeric", month: "short" }) +
    " – " +
    dateLabel(current * 7 + 6, { day: "numeric", month: "short", year: "numeric" });
  if (!dollar("#plannerBoard")) {
    main.innerHTML =
      '<div class="intro published-intro"><div><div class="headingline"><h1>Weekly rota</h1><span id="publicationBadge"></span></div>' +
      '<p class="sub">Mary House, Hastings</p>' + A.weekNavigation(current, title) +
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
  if (listing.published) {
    dollar("#publicationBadge").innerHTML = '<span class="pill draft">Published · v' + listing.version + '</span>';
  }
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
  if (main.isConnected) main.textContent = e.message;
}
document.addEventListener("click", (e) => {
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
async function accounts(message = "") {
  directory = await A.call("accounts");
  header();
  main.innerHTML =
    '<div class="intro"><div><h1>Accounts</h1><p class="sub">Manage individual sign-ins and access levels.</p></div><button class="btn primary" id="create">' + uiIcon("plus") + 'Create account</button></div><section class="board pane">' +
    (message
      ? '<p class="impact" role="status">' + safe(message) + "</p>"
      : "") +
    directory.accounts
      .map(
        (a, i) =>
          '<div class="listitem flex"><div><strong>' +
          safe(a.name) +
          '</strong><div class="sub">' +
          a.access +
          " · " +
          (!a.active
            ? "Deactivated"
            : a.pending
              ? "Awaiting password"
              : a.temporary
                ? "Temporary password"
                : "Active") +
          '</div></div><button class="btn" data-account="' +
          i +
          '">' + uiIcon("sliders") + 'Manage</button></div>',
      )
      .join("") +
    "</section>";
  dollar("#create").onclick = () => accountForm(null);
  main
    .querySelectorAll("[data-account]")
    .forEach(
      (b) =>
        (b.onclick = () =>
          accountForm(directory.accounts[Number(b.dataset.account)])),
    );
}
function accountForm(a) {
  main.innerHTML =
    '<section class="login-card"><header class="window-head"><div class="eyebrow">Account management</div><h1>' +
    (a ? safe(a.name) : "Create an account") +
    '</h1></header><form id="settings">' +
    (a
      ? "<p>Username · " + safe(a.username) + "</p>"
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
    '<div class="actions"><button class="btn primary" ' +
    (!a && !directory.people.length ? "disabled" : "") +
    ">" +
    uiIcon(a ? "check" : "plus") + (a ? "Save changes" : "Create account") +
    "</button>" +
    (a
      ? '<button type="button" class="btn" id="reset">' + uiIcon("unlock") + 'Issue temporary password</button>'
      : "") +
    '<button type="button" class="btn" id="cancel">' + uiIcon("x") + 'Cancel</button></div><p class="err" id="formError" role="alert"></p></form></section>';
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
          '<section class="login-card"><header class="window-head"><h1>Temporary password</h1></header><p>Give this to <strong>' +
          safe(r.username) +
          '</strong>. It expires in 24 hours. They will choose their own password at sign-in.</p><p class="credential">' +
          safe(r.temporaryPassword) +
          '</p><button class="btn" id="done">' + uiIcon("check") + 'Done</button></section>';
        dollar("#done").onclick = () => A.go("/accounts?week="+week);
      } else if (a?.username === me.username) A.go("/");
      else {
        A.sync();
        await accounts("Account updated.");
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
  dollar("#cancel").onclick = () => accounts().catch(fail);
}
const auditTime=value=>new Intl.DateTimeFormat("en-GB",{dateStyle:"medium",timeStyle:"long",timeZone:"Europe/London"}).format(new Date(value));
const auditDay=n=>Number.isInteger(n)?dateLabel(n,{day:"numeric",month:"short",year:"numeric"}):"";
function shiftTimes(parts){return (parts||[]).map(pair=>pair.map(clock).join("–")).join(", ");}
function auditSummary(e){
 const who=e.actor?.name||e.attemptedUsername||e.source||"System";
 const what=[e.names?.join(", "),e.kind,e.type,e.record,auditDay(e.first)].filter(Boolean).join(" · ");
 const parts=e.changes?.parts;
 return who+" · "+(e.verb||e.action)+" "+what+(parts?" · "+[shiftTimes(parts.before),shiftTimes(parts.after)].filter(Boolean).join(" → "):"");
}
async function auditScreen(){
 header();
 main.innerHTML='<section class="board pane"><h1>Audit Log</h1><p id="coverage"></p><form id="auditFilters" class="audit-filters">'+
 [["q","Search","search"],["actor","Changed by","text"],["person","Affected staff member","text"],["since","Action from (UTC)","datetime-local"],["until","Action until (UTC)","datetime-local"],["first","Rota or payroll from","date"],["last","Rota or payroll through","date"],["action","Exact action","text"]].map(([id,label,type])=>'<label class="field">'+label+'<input name="'+id+'" type="'+type+'"></label>').join("")+
 '<label class="field">Outcome<select name="outcome"><option value="">All outcomes</option><option>completed</option><option>blocked</option><option>failed</option></select></label><button class="btn primary">' + uiIcon("search") + 'Search</button></form><div class="actions"><button class="btn" id="auditExport">' + uiIcon("download") + 'Export filtered CSV</button><button class="btn" id="auditPrev">' + uiIcon("left") + 'Previous</button><button class="btn" id="auditNext">' + uiIcon("right") + 'Next</button></div><p id="auditStatus" role="status"></p><div id="auditRows"></div></section>';
 const form=dollar("#auditFilters"),box=dollar("#auditRows"),status=dollar("#auditStatus");
 const prev=dollar("#auditPrev"), next=dollar("#auditNext"), exportButton=dollar("#auditExport");
 let filters={},anchor,pages=[],result,serial=0;
 async function load(nextPages = pages){
   const turn=++serial;
   prev.disabled = next.disabled = exportButton.disabled = true;
   status.textContent = "Loading audit events…";
   box.replaceChildren();
   try{
    const r=await A.call("audit",{...filters,anchor,before:nextPages.at(-1)});if(turn!==serial)return;
    result=r;anchor=r.anchor;pages=nextPages;
    exportButton.disabled=false;
    dollar("#coverage").textContent=(A.sim?"Demonstration history stored in this browser. ":"")+"Coverage began "+auditTime(r.coverage)+".";
    status.textContent="Page "+(pages.length+1)+" · "+r.rows.length+" events";
    dollar("#auditPrev").disabled=!pages.length;dollar("#auditNext").disabled=!r.more;
    box.innerHTML=r.rows.map(e=>'<details class="audit-row"><summary><time>'+safe(auditTime(e.stamp))+'</time> <strong>'+safe(e.action)+'</strong> <span>'+safe(e.outcome)+'</span><br>'+safe(auditSummary(e))+'</summary><pre></pre></details>').join("")||"<p>No matching events.</p>";
    box.querySelectorAll("details").forEach((el,i)=>el.ontoggle=async()=>{
      const pre=el.querySelector("pre");
      if (!el.open || pre.textContent || el.getAttribute("aria-busy")==="true") return;
      el.setAttribute("aria-busy","true");
      try{
        const d=await A.call("audit",{id:r.rows[i].id}),event=d.rows[0];
        if (turn!==serial) return;
        pre.textContent=JSON.stringify(event,null,2);
        const links=document.createElement("div");links.className="actions";el.append(links);
        for(const [label,query] of [["Related operation",{operation:event.operation}],["Previous record event",{id:event.related}],["Preceding payroll unlock",{id:event.lastUnlock}]]){
          if(!Object.values(query)[0])continue;
          const link=document.createElement("button");link.className="btn";setButtonLabel(link, "history", label);links.append(link);
          link.onclick=async()=>{try{link.disabled=true;
            const rows=[]; let cursor;
            do {
              const page=await A.call("audit",{...query,anchor:r.anchor,before:cursor});
              rows.push(...page.rows); cursor=page.more ? page.rows.at(-1).id : null;
            } while(cursor);
            pre.textContent=JSON.stringify(rows,null,2);}catch(error){status.textContent=error.message;}finally{link.disabled=false;}};
        }
      }catch(e){if(turn===serial)status.textContent=e.message;}
      finally{el.removeAttribute("aria-busy");}
    });
   }catch(e){
     if(turn!==serial)return;
     status.textContent=e.message+" ";
     const retry=document.createElement("button");
     retry.className="btn";setButtonLabel(retry, "refresh", "Retry search");retry.onclick=()=>load(nextPages);
     status.append(retry);
   }
 }
 form.onsubmit=e=>{e.preventDefault();filters=Object.fromEntries(new FormData(form));for(const k of ["since","until"])if(filters[k])filters[k]+="Z";anchor=null;load([]);};
 next.onclick=()=>load([...pages,result.rows.at(-1).id]);
 prev.onclick=()=>load(pages.slice(0,-1));
 dollar("#auditExport").onclick=async()=>{
   try{const r=await A.call("audit",{...filters,anchor,export:true});const url=URL.createObjectURL(new Blob(["\uFEFF",auditCsv(r.rows)],{type:"text/csv;charset=utf-8"}));
   const link=document.createElement("a");link.href=url;link.download="Mary-House-audit.csv";link.click();setTimeout(()=>URL.revokeObjectURL(url),3000);status.textContent=r.rows.length+" events exported.";}catch(e){status.textContent=e.message;}
 };
 await load();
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
  if (path === "/audit" && me.access === "Manager") { auditScreen().catch(fail); return; }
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
