"""Attendance reconciliation, concurrent shift editing and a corrected Long day."""
from tab_controls import tab_control
import csv
import json
from playwright.sync_api import expect
from findings import act, tab, commit, check_report
from review13 import iso
from upgrade import prepare_source


def prepare(env, root):
    prepare_source(env,root,"25a482d085287525a1c0f9b6f58737bf17ba9c8e","""
import {database} from "./db.mjs";
const db=await database(), person="MH041", actor="fixture.earlier";
const decide=async(type,fields)=>db.decision({type,...fields,rev:(await db.read()).ledger.rev},actor);
try {
  const s=await db.save({person,day:28,kind:"Custom",parts:[[480,720]]},actor);
  const course=await decide("session",{people:[person],day:28,title:"Earlier workshop",mode:"timed",context:"on",start:540,end:600});
  await decide("attendance",{session:course.session,person,attendanceMode:"full"});
  await decide("actual",{id:s.id,minutes:240,category:"Sick leave",reason:"Recorded sickness"});
} finally {await db.close();}
""")


def audit_events(page,v,navigate,request,action,pid,outcome,actor,record=None,**dates):
    filters=dict(action=action,outcome=outcome,**dates)
    if pid:filters["person"]=pid
    if record:filters["q"]=record
    matches=request(page,"audit",dict(export=True,**filters))["rows"]
    assert matches,(action,pid,outcome,record)
    navigate(page,"/audit")
    for key,value in filters.items():
        f=v.locator(f'[name="{key}"]')
        if key=="outcome":f.select_option(value)
        else:f.fill(value)
    v.locator("#auditFilters button").click()
    expect(v.locator("#auditStatus")).to_have_text(f"Page 1 · {len(matches)} events")
    rows=v.locator(".audit-row");expect(rows).to_have_count(len(matches))
    ids=set()
    for row in rows.all():
        row.locator("summary").click();detail=row.locator("pre");expect(detail).to_contain_text('"id"')
        event=json.loads(detail.inner_text())
        assert event["actor"]["username"]==actor and (not pid or pid in event["people"]),event
        ids.add(event["id"])
    with page.expect_download() as download:v.locator("#auditExport").click()
    with open(download.value.path(),encoding="utf-8-sig") as f:export=list(csv.DictReader(f))
    assert {r["id"] for r in export}==ids
    return export


def workflows(page,v,signer,signview,reader,staff,navigate,request,decision):
    phone=page.url.startswith("file:")
    def state(): return request(page,"rota")
    names={p["id"]:p["name"] for p in state()["people"]}
    def manager(week=0,host=page,view=v):
        navigate(host,"/manager?week="+str(week))
        expect(view.locator(".personrow")).to_have_count(50)
    def allocate(pid,day,kind,start,end):
        return request(page,"shift",dict(person=pid,day=day,kind=kind,parts=[[start,end]]))
    def payroll(pid,host=page,view=v):
        manager(host=host,view=view);tab(view,"payroll");view.locator("#payPerson").select_option(pid)
    def adjust(s,host=page,view=v):
        payroll(s["person"],host,view);view.locator(f'[data-actual="{s["id"]}"]').click()
    def edit(s):
        manager(s["day"]//7);v.locator(f'[data-edit="{s["id"]}"]').first.click()
    def issue(week):
        manager(week);act(v,"publish");v.locator("#pubReason").fill("Fictional staffing check");commit(v)
        return state()["ledger"]["publications"][-1]
    def cell(pid,day):
        navigate(reader,"/planner?week="+str(day//7))
        return staff.locator(".personrow").filter(has_text=names[pid]).locator("td").nth(day%7)
    def handover(pid,values,week=1,signed=False):
        payroll(pid)
        if signed:tab_control(v, "handoverChoice").select_option("4/1")
        if not phone:
            check_report(page,values,week)
        else:
            row=v.locator(".payScroll tbody tr").nth(week-1).locator("td")
            for i,value in values.items():assert float(row.nth(i).inner_text())==value
    def actual(s,start,end,day=None,host=page,view=v):
        adjust(s,host,view);view.locator("#category").select_option("Care worked");view.locator("#noWork").uncheck()
        view.locator("#actStart").fill(start);view.locator("#actEnd").fill(end)
        if day is not None:view.locator("#actualDay").select_option(str(day))
        view.locator("#adjustReason").fill("Confirmed fictional attendance");commit(view)
    def training(sid):
        manager();tab(v,"training");v.locator(f'[data-session="{sid}"]').first.click()
    def mark(pid,sid,mode):
        training(sid);v.locator(f'[data-attend="{sid},{pid}"]').click()
        v.locator("#attMode").select_option(mode);commit(v)
    def whole(s):
        adjust(s);v.locator("#category").select_option("Sick leave")
        v.locator("#adjustReason").fill("Confirmed fictional absence");commit(v)
    def audit(*args):
        return audit_events(page,v,navigate,request,*args)

    if not phone:
        before=state()
        assert "09:00–10:00" in decision("close",422,start=4,weeks=8)["error"]
        assert state()==before
    decision("payrollWindow",start=0,length=4)
    rn="Registered nurse"
    for band in ["Daily","Early","Late"]:decision("target",day=0,band=band,counts={rn:1})

    # A holds the plan editor open while B confirms the attendance through Payroll.
    early=allocate("MH001",3,"Early",450,870)
    edit(early);v.locator("#end0").fill("14:45")
    expect(v.locator("#impact")).not_to_contain_text("Attendance needs review")
    actual(early,"07:30","14:30",host=signer,view=signview)
    confirmed=state();act(v,"save");expect(v.locator("#error")).to_contain_text("another session")
    expect(v.locator("#impact")).to_contain_text("Attendance needs review")
    expect(v.locator("#impact")).to_contain_text("07:30–14:30")
    assert state()==confirmed
    before_issue=issue(0)
    def early_gaps(snapshot):
        return [g for g in snapshot["gaps"] if g["band"]=="Early" and g["day"]==3]
    assert not early_gaps(before_issue)
    manager();v.locator('thead [data-day="3"]').click()
    expect(v.locator("#drawer .issue-card").filter(has_text="Early")).to_have_count(0)
    expect(cell("MH001",3)).to_contain_text("07:30–14:30")
    handover("MH001",{1:7,4:7})
    edit(early);v.locator("#end0").fill("14:45")
    for text in ["Attendance needs review","07:30–14:30","0 of 1"]:expect(v.locator("#impact")).to_contain_text(text)
    # Capture the successful request so the test replays its exact operation ID.
    if phone:
        page.evaluate("""()=>{
          const original=MarySimulator.fetch.bind(MarySimulator);
          MarySimulator.fetch=(url,init)=>{
            if(url==='/api/shift'){window.savedShiftRequest=JSON.parse(init.body);MarySimulator.fetch=original}
            return original(url,init)
          }
        }""")
        act(v,"save");expect(v.locator("#drawer")).to_be_hidden();payload=page.evaluate("savedShiftRequest")
    else:
        with page.expect_request(lambda r:r.url.endswith("/api/shift") and r.method=="POST") as sent:act(v,"save")
        expect(v.locator("#drawer")).to_be_hidden();payload=sent.value.post_data_json
    saved=state();record=next(a for a in saved["ledger"]["actuals"] if a["id"]==early["id"])
    assert record["minutes"]==420 and record["review"]
    assert request(page,"shift",payload)["rev"]==next(s["rev"] for s in saved["shifts"] if s["id"]==early["id"])
    assert state()==saved
    short=early_gaps(issue(0));assert [(g["start"],g["end"],g["have"]) for g in short]==[(450,870,0)]
    expect(cell("MH001",3)).to_contain_text("Times unconfirmed")
    assert "attendance" in decision("close",422,start=0,weeks=4)["error"].lower()
    actual(early,"07:30","14:30",host=signer,view=signview)
    assert not early_gaps(issue(0))
    assert len(audit("Edit shift","MH001","blocked","rowan.ellis",early["id"]))==1
    edited=audit("Edit shift","MH001","completed","rowan.ellis",early["id"])
    assert len({e["operation"] for e in edited})==1
    audit("actual","MH001","completed","fixture.signer",early["id"])
    print("PASS MHR-089 independent manager sessions, blocked stale edit, reloaded cover and pay, deliberate edit and exact replay, reconfirmed RN, audit detail and CSV",flush=True)

    # Compare the control with the corrected duty on the very same Monday.
    direct=allocate("MH002",7,"Long day",480,960);control=issue(1)
    decision("withdraw",id=direct["id"],shiftRev=direct["rev"],reason="Remove fictional control")
    long=allocate("MH002",6,"Long day",720,0);original=issue(0)
    actual(long,"08:00","16:00",7)
    monday=issue(1);sunday=issue(0)
    def counts(pub,day):
        return [(g["band"],g.get("start",0),g.get("end",1440),g["have"]) for g in pub["gaps"]+pub["dailyMet"] if g["day"]==day and g["role"]==rn]
    assert counts(monday,7)==counts(control,7)
    assert set(counts(monday,7))=={("Early",450,480,0),("Late",840,870,0),("Late",960,1260,0),("Daily",0,1440,1)},counts(monday,7)
    assert ("Daily",0,1440,0) in counts(sunday,6)
    assert all(x in state()["ledger"]["publications"] for x in [control,original,before_issue])
    manager(1);v.locator('thead [data-day="7"]').click()
    for section in ["#drawer","#content"]:
        if section=="#content":manager(1);tab(v,"checks")
        for band,interval in [("Early","07:30–08:00"),("Late","14:00–14:30"),("Late","16:00–21:00")]:
            expect(v.locator(section+" .issue-card").filter(has_text="Mon 7 Dec").filter(has_text=band).filter(has_text=interval)).to_contain_text("0 of 1")
    expect(cell("MH002",7)).to_contain_text("08:00–16:00")
    print("PASS MHR-090 both Monday staffing screens and published counts match the direct Long day, Sunday zero, staff hours and prior issues",flush=True)

    for i,pid in enumerate(["MH030","MH031"]):
        s=allocate(pid,i,"Custom",480,720)
        if i:
            manager();tab(v,"training");act(v,"bookTraining")
            v.locator("#trTitle").fill("Default workshop");v.locator("#trDay").fill(iso(i))
            v.locator("#trEnd").fill("10:00");v.locator(f'[name="trPeople"][value="{pid}"]').check();commit(v)
            sid=next(c["id"] for c in state()["sessions"] if c["title"]=="Default workshop")
            whole(s);mark(pid,sid,"full")
        else:
            sid=decision("session",people=[pid],day=i,title="On-duty workshop",mode="timed",context="on",start=540,end=600)["session"]
            mark(pid,sid,"full");whole(s)
        payroll(pid);expect(v.locator('[data-action="closePay"]')).to_be_disabled()
        v.locator("#pendingTraining summary").click()
        for note in [names[pid],"09:00–10:00","sickness"]:expect(v.locator("#pendingTraining")).to_contain_text(note)
        training(sid);expect(v.locator("#drawer .impact").filter(has_text="09:00–10:00")).to_contain_text(names[pid])
        before=state();assert "09:00–10:00" in decision("close",422,start=0,weeks=4)["error"] and state()==before
        if not i:
            mark(pid,sid,"absent")
            training(sid);v.locator(f'[data-attend="{sid},{pid}"]').click()
            v.locator("#override").fill("1");act(v,"commitDecision")
            expect(v.locator("#decisionError")).to_contain_text("reason")
            v.locator("#paidReason").fill("Authorised fictional paid absence");commit(v)
            handover(pid,{1:5,4:0,5:1,9:4});expect(v.locator('[data-action="closePay"]')).to_be_enabled()
            training(sid);v.locator(f'[data-attend="{sid},{pid}"]').click()
            v.locator("#override").fill("");v.locator("#paidReason").fill("");commit(v)
        else:
            actual(s,"08:00","12:00")
            edit(s);v.locator("[data-sickness]").click();v.locator("#sickMode").select_option("part")
            v.locator("#sickTime").fill("10:00");v.locator("#sickEnd").fill("12:00");commit(v)
        issue(0);issued=cell(pid,i)
        expect(issued).not_to_contain_text("Sick")
        if i:
            for t in ["Attended","09:00–10:00","08:00–09:00"]:expect(issued).to_contain_text(t)
            expect(issued).not_to_contain_text("12:00")
        else:
            expect(issued).to_contain_text("Unavailable");expect(issued).not_to_contain_text("Attended")
        audit("attendance",pid,"completed","rowan.ellis",sid)
    for signed in [False,True]:
        if signed:
            payroll("MH030");act(v,"closePay");commit(v)
        for pid,week,values in [
            ("MH030",1,{1:4,4:0,5:0,9:4}),("MH031",1,{1:4,4:1,5:1,9:2}),
            ("MH001",1,{1:7,4:7}),("MH002",1,{1:8,4:8}),("MH002",2,{1:0,4:0})]:
            handover(pid,values,week,signed)
    for outcome in ["blocked","completed"]:audit("close",None,outcome,"rowan.ellis")
    print("PASS MHR-088 both entry orders and reconciliations, private publications, audit/CSV and exact open and signed handover rows; MHR-089/090 signed totals",flush=True)
