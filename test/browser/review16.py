"""Live staffing warnings, training during leave and the originating payroll lock."""
from tab_controls import tab_control
import json
from playwright.sync_api import expect
from findings import act,tab,commit,check_report
from review13 import iso
from review15 import audit_events
from upgrade import prepare_source


def prepare(env,root):
    prepare_source(env,root,"90b56df4e606d56918c761db47114be2d257a083","""
import {database} from "./db.mjs";
const db=await database(),person="MH040",actor="fixture.earlier";
const change=async(type,fields)=>db.decision({type,...fields,rev:(await db.read()).ledger.rev},actor);
try {
  const s=await db.save({person,day:56,kind:"Custom",parts:[[480,720]]},actor);
  const c=await change("session",{people:[person],day:56,title:"Earlier workshop",mode:"timed",context:"on",start:540,end:600});
  await change("attendance",{person,session:c.session,attendanceMode:"full"});
  await change("booking",{person,category:"Maternity leave",rows:[{day:56,shift:s.id,start:480,end:720}]});
} finally {await db.close();}
""")


def workflows(page,v,signer,b,reader,staff,navigate,request,decision):
    phone=page.url.startswith("file:")
    def state():return request(page,"rota")
    names={p["id"]:p["name"] for p in state()["people"]}
    def manager(week=0,host=page,view=v):
        navigate(host,"/manager?week="+str(week));expect(view.locator(".personrow")).to_have_count(50)
    def alloc(pid,day,kind,start,end):
        return request(page,"shift",dict(person=pid,day=day,kind=kind,parts=[[start,end]]))
    def edit(shift,host=page,view=v):
        manager(shift["day"]//7,host,view);view.locator(f'[data-edit="{shift["id"]}"]').first.click()
    def issue(week):
        manager(week);act(v,"publish");v.locator("#pubReason").fill("Fictional staffing check");commit(v)
        return state()["ledger"]["publications"][-1]
    def issued(pid,day):
        navigate(reader,"/planner?week="+str(day//7))
        return staff.locator(".personrow").filter(has_text=names[pid]).locator("td").nth(day%7)
    def payroll(pid,version=None):
        manager();tab(v,"payroll")
        if version:tab_control(v, "handoverChoice").select_option(version)
        v.locator("#payPerson").select_option(pid)
    def report(pid,values,week=1,version=None):
        payroll(pid,version)
        if not phone:check_report(page,values,week)
        else:
            row=v.locator(".payScroll tbody tr").nth(week-1).locator("td")
            for i,value in values.items():assert float(row.nth(i).inner_text())==value
    def audit(*args,**dates):return audit_events(page,v,navigate,request,*args,**dates)
    def course(pid,day,title,start=540,end=600,context="on"):
        return decision("session",people=[pid],title=title,day=day,start=start,end=end,mode="timed",context=context)["session"]
    def training(sid,day):
        manager(day//7);tab(v,"training");v.locator(f'[data-session="{sid}"]').first.click()
    def mark(pid,sid,day,mode):
        training(sid,day);v.locator(f'[data-attend="{sid},{pid}"]').click()
        v.locator("#attMode").select_option(mode);commit(v)
    def save(view):
        act(view,"save");expect(view.locator("#drawer")).to_be_hidden()
    if not phone:
        before=state();assert "Maternity leave 09:00–10:00" in decision("close",422,start=8,weeks=12)["error"]
        assert state()==before
    decision("payrollWindow",start=0,length=4)
    role="Registered nurse";decision("target",day=0,band="Early",counts={role:1})
    for day in [0,7,14]:
        a=alloc("MH001",day,"Early",450,870);other=alloc("MH002",day,"Early",450,870)
        second=other if day!=14 else alloc("MH030",day+1,"Early",450,870)
        edit(a);v.locator("#end0").fill("12:00")
        edit(second,signer,b);b.locator("#end0").fill("12:00")
        for view in [v,b]:expect(view.locator("#impact")).to_contain_text("minimum is met" if view==v or day!=14 else "No shift staffing target")
        save(b)
        if day!=14:
            baseline=state();act(v,"save")
            expect(v.locator("#error")).to_contain_text("Review the updated cover")
            for t in ["12:00–14:30","0 of 1"]:expect(v.locator("#impact")).to_contain_text(t)
            expect(v.locator("#end0")).to_have_value("12:00")
            assert state()==baseline
        if day==0:
            page.once("dialog",lambda d:d.accept());act(v,"close");expect(v.locator("#drawer")).to_be_hidden()
        elif day==7:
            if phone:
                page.evaluate("""()=>{const old=MarySimulator.fetch.bind(MarySimulator);MarySimulator.fetch=(url,init)=>{
                  if(url==='/api/shift'){window.reviewedRequest=JSON.parse(init.body);MarySimulator.fetch=old}return old(url,init)}}""")
                save(v);payload=page.evaluate("reviewedRequest")
            else:
                with page.expect_request(lambda r:r.url.endswith("/api/shift") and r.method=="POST") as sent:save(v)
                payload=sent.value.post_data_json
            saved=state();assert request(page,"shift",payload)["rev"]==a["rev"]+1 and state()==saved
        else:save(v)
        snap=issue(day//7);gaps=[g for g in snap["gaps"] if g["day"]==day and g["role"]==role and g["band"]=="Early"]
        assert [(g["start"],g["end"],g["have"]) for g in gaps]==([(720,870,0)] if day==7 else [])
        expect(issued(a["person"],day)).to_contain_text("07:30–14:30" if day==0 else "07:30–12:00")
        manager(day//7);v.locator(f'thead [data-day="{day}"]').click()
        for section in ["#drawer","#content"]:
            if section=="#content":manager(day//7);tab(v,"checks")
            cards=v.locator(section+" .issue-card").filter(has_text=["Mon 30 Nov","Mon 7 Dec","Mon 14 Dec"][day//7]).filter(has_text="Early")
            if day==7:
                expect(cards).to_contain_text("12:00–14:30");expect(cards).to_contain_text("0 of 1")
            else:expect(cards).to_have_count(0)
        assert len(audit("Edit shift",second["person"],"completed","fixture.signer",second["id"]))==1
        if day!=14:assert len(audit("Edit shift",a["person"],"blocked","rowan.ellis",a["id"]))==1
        if day:assert len(audit("Edit shift",a["person"],"completed","rowan.ellis",a["id"]))==1
    print("PASS MHR-091 two managers, retained noon draft, cancellation preserves cover, deliberate shortage, unrelated save and exact retry; staff issue, both staffing screens, audit actors and CSV",flush=True)

    resolved={}
    for i,(category,column) in enumerate([("Compassionate leave",7),("Maternity leave",8)]):
        for attended in [False,True]:
            pid="MH0"+str(30+2*i+int(attended));day=1
            alloc(pid,day,"Custom",480,720);sid=course(pid,day,"Example workshop "+pid)
            first=bool(i)==attended
            if first:mark(pid,sid,day,"full")
            manager();tab(v,"leave");act(v,"teamLeave");v.locator("#chooseLeaveStaff").select_option(pid)
            v.locator("#leaveType").select_option(category);v.locator("#leaveDateMode").select_option("dates")
            v.locator("#leaveFrom").fill(iso(day));v.locator("#leaveTo").fill(iso(day));commit(v)
            if not first:mark(pid,sid,day,"full")
            training(sid,day);warning=v.locator("#drawer .impact").filter(has_text="09:00–10:00")
            for text in [names[pid],category]:expect(warning).to_contain_text(text)
            payroll(pid);expect(v.locator('[data-action="closePay"]')).to_be_disabled()
            v.locator("#pendingTraining summary").click()
            for text in [names[pid],category,"09:00–10:00"]:expect(v.locator("#pendingTraining")).to_contain_text(text)
            before=state();assert category in decision("close",422,start=0,weeks=4)["error"] and state()==before
            if attended:
                book=next(k for k in before["ledger"]["bookings"] if k["person"]==pid)
                manager();tab(v,"leave");v.locator(f'[data-booking="{book["id"]}"]').click()
                v.locator("#ls0").fill("10:00");expect(v.locator("#lh0")).to_have_value("2");commit(v)
            else:mark(pid,sid,day,"absent")
            issue(0);cell=issued(pid,day);expect(cell).not_to_contain_text(category)
            if attended:
                for t in ["08:00–09:00","Attended","09:00–10:00"]:expect(cell).to_contain_text(t)
                expect(cell).not_to_contain_text("12:00")
            else:
                expect(cell).to_contain_text("Unavailable");expect(cell).not_to_contain_text("Attended")
            values={1:4,4:int(attended),5:int(attended),column:2 if attended else 4}
            report(pid,values);resolved[pid]=values
            audit("attendance",pid,"completed","rowan.ellis",sid)
    print("PASS MHR-092 four leave/training reconciliations, both entry orders and categories, private republished duties, open handover and attendance audit/CSV",flush=True)

    pid="MH039";day=28
    s=alloc(pid,27,"Night",1230,0)
    def adjustment():
        payroll(pid);v.locator(f'[data-actual="{s["id"]}"]').click()
    adjustment();v.locator("#actStart").fill("08:00");v.locator("#actEnd").fill("12:00")
    v.locator("#actualDay").select_option("28");v.locator("#adjustReason").fill("Confirmed Monday duty");commit(v)
    sid=course(pid,day,"Monday morning");later=course(pid,day,"Monday afternoon",780,840,"auto")
    mark(pid,sid,day,"full")
    adjustment();v.locator("#category").select_option("Sick leave");v.locator("#adjustReason").fill("Whole assignment");commit(v)
    assert "09:00–10:00" in decision("close",422,start=0,weeks=4)["error"]
    mark(pid,sid,day,"absent")
    payroll(pid);act(v,"closePay");commit(v);frozen=state()["ledger"]["closed"]
    for member,values in resolved.items():report(member,values,version="4/1")
    training(sid,day);expect(v.locator(".pay-lock")).to_contain_text("27 Dec")
    v.locator(f'[data-attend="{sid},{pid}"]').click()
    v.locator("#attMode").select_option("full")
    expect(v.locator("#decisionError")).to_contain_text("27 Dec")
    expect(v.locator('[data-action="commitDecision"]')).to_be_disabled()
    baseline=state()
    refused=request(signer,"decision",dict(type="attendance",person=pid,session=sid,attendanceMode="full",rev=baseline["ledger"]["rev"]),422)
    for t in ["27/12/2026","Unlock"]:assert t in refused["error"],refused
    assert state()==baseline
    ids=[]
    for civil in [27,28]:
        rows=audit("attendance",pid,"blocked","fixture.signer",sid,first=iso(civil),last=iso(civil))
        assert len(rows)==1 and rows[0]["explanation"]=="Payroll locked" and json.loads(rows[0]["spans"])==[[27,28]]
        ids.append(rows[0]["id"])
    assert ids[0]==ids[1]
    assert not request(page,"audit",dict(action="attendance",person=pid,q=sid,outcome="blocked",first=iso(29),last=iso(29),export=True))["rows"]
    issue(4);cell=issued(pid,28);expect(cell).to_contain_text("Unavailable");expect(cell).to_contain_text("08:00–12:00");expect(cell).not_to_contain_text("Attended")
    report(pid,{1:3.5,4:0,9:3.5},4,"4/1")
    mark(pid,later,day,"full")
    payroll(pid);act(v,"unlockPay");v.locator("#unlockReason").fill("Fictional authorised review");commit(v)
    mark(pid,sid,day,"full")
    assert "09:00–10:00" in decision("close",422,start=0,weeks=4,resignVersion=1)["error"]
    assert "09:00–10:00" in decision("close",422,start=4,weeks=8)["error"]
    mark(pid,sid,day,"absent");payroll(pid);act(v,"closePay");commit(v)
    decision("payrollWindow",start=4,length=4);payroll(pid);act(v,"closePay");commit(v)
    assert frozen in state()["ledger"]["periods"]
    for version in ["4/1","4/2"]:report(pid,{1:3.5,4:0,9:3.5},4,version)
    report(pid,{1:1,4:0,5:1,9:0},1,"8/1")
    print("PASS MHR-093 reviewed lock in manager, server refusal, both searchable dates/actor/CSV, Monday issue and independent workshop, authorised unlock and both periods signed; original and re-signed PDFs. MHR-092 signed PDFs",flush=True)
