"""Acceptance journeys for MHR-048 through MHR-052 using fictional PostgreSQL records."""
from findings import open_audit_filters, open_audit_record
from tab_controls import tab_control
from datetime import date, timedelta
import json
from playwright.sync_api import expect
from findings import set_exceptional_hours
from review3 import audit_csv
from upgrade import prepare_source


def prepare(env, root):
    prepare_source(env,root,"59fc43c09bd5b17fd2c1dc206b55ccf816ea72b4","""
import {database} from './db.mjs';
const db=await database();
const decision=async(type,fields)=>db.decision({type,...fields,rev:(await db.read()).ledger.rev},'fixture.manager');
try {
  await decision("target",{day:0,band:"Daily",counts:{"Registered nurse":1}});
  for (const week of [20,24]) {
    const person='MH001', day=week*7;
    const s=await db.save({person,day,kind:'Early',parts:[[450,870]]},'fixture.manager');
    await decision('actual',{id:s.id,category:'Care worked',start:420,end:900,minutes:480,extraPaid:60,
      extraReason:'Independent allowance',reason:'Extended attendance'});
    await decision('booking',{person,category:'Annual leave',week,weekMinutes:2100,keepShifts:false});
    await decision('publish',{week,reason:'Historical fixture'});
  }
  await decision('close',{start:24,weeks:28});
  const d=await db.read();
  const old=d.ledger.closed.report.find(p=>p.id==='MH001').total;
  if(old['Care worked']!==60 || old['Annual leave']!==2100 || old['Exceptional paid credit']!==60)
    throw Error('Reviewed-build fixture did not reproduce the historical figures');
} finally {await db.close();}
""")


def run(page,staff,base,manager,api,state,decision,allocation,payroll,report,publish,act,tab,commit):
    names={p["id"]:p["name"] for p in state()["people"]}
    def iso(day):return str(date(2026,11,30)+timedelta(days=day))
    def grid(view,pid,day):
        return view.locator(".personrow").filter(has_text=names[pid]).locator("td").nth(day%7)
    def staffcell(pid,day):
        staff.goto(base+"/planner?week="+str(day//7))
        return grid(staff,pid,day)
    def dayview(day):
        manager(day//7);page.locator(f'thead [data-day="{day}"]').click()
    def line(pid):return page.locator(".dayline").filter(has_text=names[pid])
    def pay(pid,values,week=0,version=None):
        manager(week);payroll(pid)
        if version:tab_control(page, "handoverChoice").select_option(f"{week+4}/{version}")
        report(values)
    def adjust(s):
        manager(s["day"]//7);payroll(s["person"])
        page.locator(f'[data-actual="{s["id"]}"]').click()
    def actual(s,start,end,extra=60,**more):
        decision("actual",id=s["id"],category="Care worked",start=start,end=end,minutes=(end-start)%1440,
                 extraPaid=extra,extraReason="Private retained allowance" if extra else "",reason="Actual times",**more)
    def stored(s):
        return next(a for a in state()["ledger"]["actuals"] if a["id"]==s["id"])

    # Upgrade editable and locked whole-week bookings and re-sign a new version.
    frozen=next(p for p in state()["ledger"]["periods"] if p["start"]==24)
    issues=state()["ledger"]["publications"]
    decision("payrollWindow",start=20,length=4)
    pay("MH001",{1:36,4:0,6:35,11:1},20)
    pay("MH001",{1:37,4:1,6:35,11:1},24,1)
    expect(staffcell("MH001",168)).to_contain_text("07:00–07:30 / 14:30–15:00")
    decision("unlock",weeks=28,version=1,reason="Reconcile original leave")
    decision("close",start=24,weeks=28,resignVersion=1)
    pay("MH001",{1:36,4:0,6:35,11:1},24,2)
    pay("MH001",{1:37,4:1,6:35,11:1},24,1)
    assert next(p for p in state()["ledger"]["periods"] if p["start"]==24 and p["version"]==1)==frozen
    assert state()["ledger"]["publications"]==issues

    decision("payrollWindow",start=0,length=4)
    figures={}
    for n,category in enumerate(["Annual leave","Compassionate leave","Maternity leave","Annual leave"]):
        pid=f"MH00{n+1}";s=allocation(pid,n);actual(s,420,900)
        manager();tab(page,"leave");act(page,"teamLeave")
        page.locator("#chooseLeaveStaff").select_option(pid);page.locator("#leaveType").select_option(category)
        page.locator("#weekHours").fill("35")
        if n==3:page.locator("#keepWeekShifts").check()
        commit(page)
        figures[pid]={1:44 if n==3 else 36,4:8 if n==3 else 0,6+[0,1,2,0][n]:35,11:1}
        pay(pid,figures[pid])
        dayview(n)
        if n<3:
            expect(line(pid)).to_contain_text("No confirmed interval")
            expect(page.locator(".issue-card").filter(has_text="Daily").filter(has_text="Registered Nurse")).to_contain_text("0 of 1")
        else:expect(line(pid)).to_contain_text("07:00–15:00")
    manager();publish()
    for n in range(3):expect(staffcell(f"MH00{n+1}",n)).to_contain_text("Unavailable")
    expect(staffcell("MH004",3)).to_contain_text("07:00–15:00")

    for pid,old,new in [("MH005",0,1),("MH006",1,0)]:
        s=allocation(pid,4);actual(s,630,870,old*60)
        for extra,why in [(old,"Sickness entered"),(new,"Allowance reviewed")]:
            adjust(s);page.locator("#category").select_option("Sick leave");set_exceptional_hours(page, str(extra))
            page.locator("#extraReason").fill("Private approved allowance" if extra else "")
            page.locator("#adjustReason").fill(why);commit(page)
        manager();page.locator(f'[data-edit="{s["id"]}"]').first.click()
        page.locator("[data-sickness]").click();page.locator("[data-clearlegacy]").click()
        page.locator("#clearReason").fill("Private correction note");commit(page)
        dayview(4);expect(line(pid)).to_contain_text("10:30–14:30")
        assert stored(s)["intervals"]==[[4*1440+630,4*1440+870]]
        assert stored(s)["extraReason"]==("Private approved allowance" if new else "")
        figures[pid]={1:4+new,4:4,9:0,11:new};pay(pid,figures[pid])
        changed,_=audit_csv(page,base,"actual",person=pid,q=s["id"])
        cancelled,_=audit_csv(page,base,"clearSickness",person=pid,q=s["id"])
        delta=json.loads(changed[0]["changes"])
        assert delta["extraPaid"]=={"before":old*60,"after":new*60} and delta["extraReason"]=={"changed":True}
        assert int(cancelled[0]["id"])>int(changed[0]["id"]) and "extraPaid" not in json.loads(cancelled[0]["changes"])
        assert "Private " not in str(changed+cancelled)
    print("PASS MHR-048/049 whole-week cases, migration, re-sign, previous issue, cancellation and private audit CSV",flush=True)

    def allocate_split(pid,finish):
        manager();page.locator(f'[data-new="{pid},6"]').click();act(page,"quickDetails")
        page.locator("#kind").select_option("Split")
        for k,v in {"start0":"20:30","end0":finish,"start1":"01:00","end1":"08:00"}.items():page.locator("#"+k).fill(v)
        page.locator("#secondDayOffset").select_option("1")
        act(page,"save");expect(page.locator("#drawer")).to_be_hidden()
        return next(s for s in state()["shifts"] if s["day"]==6 and s["person"]==pid)
    allocate_split("MH010","23:30")
    split=allocate_split("MH011","00:30")
    adjust(split);page.locator("#actEnd").fill("23:30")
    page.locator("#actualSecondDay").select_option("1");page.locator("#adjustReason").fill("Shorter first interval")
    expect(page.locator("#actualHours")).to_have_value("10");commit(page)
    manager();act(page,"copyWeek");page.locator("#copyTo").fill(iso(56));commit(page)
    assert next(s for s in state()["shifts"] if s["person"]=="MH010" and s["day"]==62)["credit"]==600
    for day,label in [(6,"20:30–23:30"),(7,"01:00–08:00")]:
        dayview(day)
        for pid in ["MH010","MH011"]:expect(line(pid)).to_contain_text(label)
        manager(day//7);publish()
        for pid in ["MH010","MH011"]:expect(staffcell(pid,day)).to_contain_text(label)
    for pid in ["MH010","MH011"]:figures[pid]={1:10,4:10,10:10};pay(pid,figures[pid])
    audit=api("audit",dict(export=True,person="MH011",q=split["id"],action="actual",first=iso(7),last=iso(7)))["rows"]
    assert audit[0]["spans"]==[[6,7]]

    pid="MH012";s=allocation(pid,6,1230,0,"Night");actual(s,480,540,0,actualDay=7)
    manager(1);publish();before=state()["ledger"]["publications"][-1]
    expect(staffcell(pid,7)).to_contain_text("08:00–09:00")
    manager();tab(page,"staff");page.locator(f'[data-archiveperson="{pid}"]').click();commit(page)
    manager(1);expect(grid(page,pid,7)).to_contain_text("08:00–09:00")
    dayview(7);expect(line(pid)).to_contain_text("08:00–09:00")
    manager(1);publish();expect(staffcell(pid,7)).to_contain_text("08:00–09:00")
    assert before in state()["ledger"]["publications"]
    assert "archived" in api("shift",dict(person=pid,day=9,kind="Early",parts=[[450,870]]),422)["error"]
    figures[pid]={1:1,4:1};pay(pid,figures[pid])
    manager();payroll(pid);act(page,"closePay");commit(page)
    for pid,expected in figures.items():pay(pid,expected,0,1)
    manager();payroll("MH012");tab_control(page, "handoverChoice").select_option("4/1")
    vals=[float(row.locator("td").nth(4).inner_text()) for row in page.locator(".payScroll tbody tr").all()]
    assert vals==[1,0,0,0]
    decision("unlock",weeks=4,version=1,reason="Cancel annual leave")
    manager();tab(page,"leave");page.locator(".listitem").filter(has_text=names["MH001"]).locator("[data-cancelbooking]").click();commit(page)
    pay("MH001",{1:9,4:8,6:0,11:1});dayview(0);expect(line("MH001")).to_contain_text("07:00–15:00")
    expect(staffcell("MH001",0)).to_contain_text("Unavailable")
    print("PASS MHR-050/051 civil grids, overnight allocation, actual edit, copy, archive and week attribution; all signed PDFs",flush=True)

    moved=allocation("MH002",34,1230,480,"Night")
    endmid=allocation("MH003",69,1230,0,"Night")
    decision("close",start=10,weeks=14)
    before=state()
    assert "lock" in api("shift",dict(moved,person="MH003",day=76),422)["error"].lower()
    assert "lock" in decision("actual",422,id=endmid["id"],category="Care worked",actualDay=70,start=60,end=120,minutes=60,reason="Monday change")["error"].lower()
    assert before==state()
    seen=None
    for action,ref,pid,day,spans in [
        ("Edit shift",moved["id"],p,d,[[34,35],[76,77]]) for p,d in
        [("MH002",34),("MH002",35),("MH003",76),("MH003",77)]
    ]+[("actual",endmid["id"],"MH003",70,[[69,70]])]:
        rows,e=audit_csv(page,base,action,person=pid,q=ref,first=iso(day),last=iso(day))
        assert e["outcome"]=="blocked" and e["actor"]["username"]=="rowan.ellis" and e["explanation"]=="Payroll locked"
        assert e["spans"]==spans and e["record"]==ref and json.loads(rows[0]["spans"])==spans
        assert e["id"]==rows[0]["id"] and json.loads(rows[0]["scope"])==e["scope"]
        if action=="Edit shift":
            seen=seen or e["id"]
            assert e["id"]==seen and e["scope"]["original"]["person"]=="MH002" and e["scope"]["proposed"]["person"]=="MH003"
    assert not api("audit",dict(person="MH002",q=moved["id"],first=iso(50),last=iso(50),outcome="blocked"))["rows"]
    print("PASS MHR-052 original/proposed profiles, disjoint overnight dates, Monday attempt, lock and audit detail/CSV IDs",flush=True)


def preview_audit(page, view):
    """Search the standalone app's rejected changes after reloading its stored events."""
    import csv

    def api(route, payload=None, expected=200):
        status, result = page.evaluate("""async ([route, input]) => {
          const res = await MarySimulator.fetch('/api/'+route, input ? {body:JSON.stringify(input)} : {});
          return [res.status, await res.json()];
        }""", [route, payload])
        assert status == expected, result
        return result

    def decision(kind, expected=200, **fields):
        return api("decision", dict(type=kind, rev=api("rota")["ledger"]["rev"], **fields), expected)

    moved = api("shift", dict(person="MH002", day=34, kind="Night", parts=[[1230,480]]))
    midnight = api("shift", dict(person="MH003", day=69, kind="Night", parts=[[1230,0]]))
    decision("close", start=10, weeks=14)
    before = api("rota")
    assert "lock" in api("shift", dict(moved, person="MH003", day=76), 422)["error"].lower()
    assert "lock" in decision("actual", 422, id=midnight["id"], category="Care worked", actualDay=70,
                              start=60, end=120, minutes=60, reason="Fictional Monday change")["error"].lower()
    page.reload()
    expect(view.locator(".personrow").first).to_be_visible()
    assert api("rota") == before

    def search(ref, person, day):
        civil = (date(2026,11,30) + timedelta(days=day)).isoformat()
        return api("audit", dict(q=ref, person=person, first=civil, last=civil, outcome="blocked"))["rows"]

    events = [search(moved["id"], person, day)[0] for person, day in
              [("MH002",34), ("MH002",35), ("MH003",76), ("MH003",77)]]
    assert len({e["id"] for e in events}) == 1 and not search(moved["id"], "MH002", 50)
    monday = search(midnight["id"], "MH003", 70)[0]
    assert monday["spans"] == [[69,70]] and events[0]["spans"] == [[34,35],[76,77]]
    for event in [monday, events[0]]:
        assert event["actor"]["username"] == "rowan.ellis" and event["explanation"] == "Payroll locked"

    page.evaluate("MarySimulator.navigate('/audit')")
    open_audit_filters(view)
    for field, value in dict(action="actual", q=midnight["id"], person="MH003",
                             first="2027-02-08", last="2027-02-08").items():
        view.locator('[name="'+field+'"]').fill(value)
    view.locator("#auditFilters button").click()
    row = view.locator(".audit-row").filter(has_text="blocked").first
    open_audit_record(row)
    expect(row.locator("pre")).to_contain_text(midnight["id"])
    assert str(json.loads(row.locator("pre").inner_text())["id"]) == str(monday["id"])
    with page.expect_download() as download:
        view.locator("#auditExport").click()
    with open(download.value.path(), encoding="utf-8-sig") as source:
        assert [r["id"] for r in csv.DictReader(source)] == [str(monday["id"])]
    print("PASS MHR-052 standalone phone audit, reload, date filters, detail and CSV", flush=True)
