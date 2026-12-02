"""Cross-week staffing previews and training reconciliation in separate manager and staff sessions."""
from tab_controls import tab_control
from datetime import date,timedelta
from playwright.sync_api import expect
from findings import act,tab,commit,check_report
from review13 import iso
from review15 import audit_events
from upgrade import prepare_source


def prepare(env,root):
    prepare_source(env,root,"94706eff28b3c1e285d519cd58d889a48f88fa63","""
import {database} from "./db.mjs";
const db=await database(),person="MH040";
const change=async(type,fields)=>db.decision({type,...fields,rev:(await db.read()).ledger.rev},"fixture.earlier");
try {
  const c=await change("session",{people:[person],day:56,title:"Earlier workshop",mode:"timed",start:540,end:600});
  await change("attendance",{person,session:c.session,attendanceMode:"full"});
  await change("booking",{person,category:"Maternity leave",rows:[{day:56,leave:240}]});
  await change("publish",{week:8,reason:"Earlier issue"});
} finally {await db.close();}
""")


def workflows(page,v,signer,b,reader,staff,navigate,request,decision):
    phone=page.url.startswith("file:")
    def state():return request(page,"rota")
    names={p["id"]:p["name"] for p in state()["people"]}
    def manager(week=0,host=page,view=v):
        navigate(host,"/manager?week="+str(week));expect(view.locator(".personrow")).to_have_count(50)
    def issue(week):
        manager(week);act(v,"publish");v.locator("#pubReason").fill("Fictional staffing review");commit(v)
        return state()["ledger"]["publications"][-1]
    def issued(pid,day):
        navigate(reader,"/planner?week="+str(day//7))
        return staff.locator(".personrow").filter(has_text=names[pid]).locator("td").nth(day%7)
    def alloc(pid,day,kind,start,end):
        return request(page,"shift",dict(person=pid,day=day,kind=kind,parts=[[start,end]]))
    def edit(s,host=page,view=v,day=None):
        manager((s["day"] if day is None else day)//7,host,view)
        view.locator(f'[data-edit="{s["id"]}"]').first.click()
    def save(view):
        act(view,"save");expect(view.locator("#drawer")).to_be_hidden()
    def payroll(pid,version=None):
        manager();tab(v,"payroll")
        if version:tab_control(v, "handoverChoice").select_option(version)
        v.locator("#payPerson").select_option(pid)
    def report(pid,values,week=1,version=None):
        payroll(pid,version)
        if not phone:check_report(page,values,week)
        else:
            cells=v.locator(".payScroll tbody tr").nth(week-1).locator("td")
            for k,x in values.items():assert float(cells.nth(k).inner_text())==x
    def audit(action,pid,outcome,actor,ref,**filters):
        return audit_events(page,v,navigate,request,action,pid,outcome,actor,ref,**filters)
    def training(sid,day):
        manager(day//7);tab(v,"training");v.locator(f'[data-session="{sid}"]').first.click()
    def attend(pid,sid,day,mode,start=None,end=None,locked=False):
        training(sid,day);v.locator(f'[data-attend="{sid},{pid}"]').click()
        v.locator("#attMode").select_option(mode)
        if start:v.locator("#attStart").fill(start);v.locator("#attEnd").fill(end)
        if locked:
            expect(v.locator('[data-action="commitDecision"]')).to_be_disabled()
            expect(v.locator("#decisionError")).to_contain_text("27 Dec")
            fields=dict(attendanceMode=mode)
            if start:
                fields.update(attendStart=int(start[:2])*60+int(start[3:]),attendEnd=int(end[:2])*60+int(end[3:]))
            refused=decision("attendance",422,session=sid,person=pid,**fields)
            assert "27/12/2026" in refused["error"]
        else:commit(v)
    def course(pid,day,start,end):
        return decision("session",people=[pid],title="Fictional workshop "+pid,day=day,start=start,end=end,mode="timed")["session"]
    def checks(day,expected):
        label=(date(2026,11,30)+timedelta(days=day)).strftime("%a %-d %b")
        for section in ["#drawer","#content"]:
            manager(day//7)
            if section=="#drawer":v.locator(f'thead [data-day="{day}"]').click()
            else:tab(v,"checks")
            cards=v.locator(section+" .issue-card").filter(has_text=label).filter(has_text="Early").filter(has_text="Registered Nurse")
            if expected:
                for t in expected:expect(cards).to_contain_text(t)
            else:expect(cards).to_have_count(0)
    role="Registered nurse"
    decision("payrollWindow",start=0,length=4)
    old=None
    if not phone:
        old=state()["ledger"]["publications"][-1]
        assert old["intervalsVersion"]==12
        expect(issued("MH040",56)).to_contain_text("Attended")
        expect(issued("MH040",56)).not_to_contain_text("Unavailable")
        assert "Maternity leave 09:00–10:00" in decision("close",422,start=8,weeks=12)["error"]

    # Place a Sunday duty before Monday's effective target.
    decision("target",day=6,band="Early",counts={role:0})
    decision("target",day=7,band="Early",counts={role:2})
    manager();act(v,"add");v.locator("#quickPerson").select_option("MH001");v.locator("#quickDay").fill(iso(6))
    act(v,"quickDetails");v.locator("#kind").select_option("Split")
    for field,value in [("start0","18:00"),("end0","20:00"),("start1","07:30"),("end1","14:30")]:v.locator("#"+field).fill(value)
    v.locator("#secondDayOffset").select_option("1")
    def split_warning():
        for t in ["Mon 7 Dec","07:30–14:30","1 of 2"]:expect(v.locator("#impact")).to_contain_text(t)
    split_warning();save(v)
    s=next(x for x in state()["shifts"] if x["person"]=="MH001" and x["day"]==6)
    for day in (6,7):edit(s,day=day);split_warning()
    checks(7,["07:30–14:30","1 of 2"])
    for day,t in [(6,"18:00–20:00"),(7,"07:30–14:30")]:
        snap=issue(day//7);expect(issued("MH001",day)).to_contain_text(t)
    assert [(g["have"],g["need"]) for g in snap["gaps"] if g["day"]==7 and g["band"]=="Early"]==[(1,2)]
    alloc("MH002",7,"Early",450,870);edit(s,day=7);expect(v.locator("#impact")).to_contain_text("minimum is met")
    checks(7,None);issue(1);assert snap in state()["ledger"]["publications"]
    report("MH001",{1:9,4:9})
    print("PASS MHR-096 new and reopened Split on both dates, target clears with another RN, both issued duties, nine hours in originating week",flush=True)

    for day in (14,21,35):
        a=alloc("MH001",day,"Early",450,720);other=alloc("MH002",day,"Early",450,870)
        second=other if day!=35 else alloc("MH030",day+1,"Custom",450,870)
        edit(a);v.locator("#end0").fill("14:30")
        expect(v.locator("#impact")).to_contain_text("minimum is met")
        edit(second,signer,b);b.locator("#end0").fill("12:00");save(b)
        if day!=35:
            before=state();act(v,"save");expect(v.locator("#error")).to_contain_text("Review the updated cover")
            for t in ["12:00–14:30","1 of 2"]:expect(v.locator("#impact")).to_contain_text(t)
            expect(v.locator("#end0")).to_have_value("14:30");assert state()==before
        if day==14:
            page.once("dialog",lambda d:d.accept());act(v,"close")
            expect(v.locator("#drawer")).to_be_hidden()
        else:
            if phone:
                page.evaluate("""()=>{const f=MarySimulator.fetch.bind(MarySimulator);MarySimulator.fetch=(r,i)=>{
                  if(r==='/api/shift'){window.lastShift=JSON.parse(i.body);MarySimulator.fetch=f}return f(r,i)}}""")
                save(v);payload=page.evaluate("lastShift")
            else:
                with page.expect_request(lambda r:r.method=="POST" and r.url.endswith("/api/shift")) as sent:save(v)
                payload=sent.value.post_data_json
            before=state();assert request(page,"shift",payload)["rev"]==a["rev"]+1 and state()==before
        snap=issue(day//7);gaps=[g for g in snap["gaps"] if g["day"]==day and g["band"]=="Early"]
        assert [(g["start"],g["end"],g["have"]) for g in gaps]==([] if day==35 else [(720,870,0 if day==14 else 1)])
        expect(issued(a["person"],day)).to_contain_text("07:30–12:00" if day==14 else "07:30–14:30")
        if day==21:checks(day,["12:00–14:30","1 of 2"])
        assert len(audit("Edit shift",second["person"],"completed","fixture.signer",second["id"]))==1
        if day!=35:assert len(audit("Edit shift",a["person"],"blocked","rowan.ellis",a["id"]))==1
        if day!=14:assert len(audit("Edit shift",a["person"],"completed","rowan.ellis",a["id"]))==1
    print("PASS MHR-095 two managers, draft retained, cancellation and deliberate save, Day and Staffing checks, published cover, unrelated save, exact retry and audit CSV",flush=True)

    resolved={}
    for i,category in enumerate(["Compassionate leave","Maternity leave"]):
        for weekly in [False,True]:
            for before in [False,True]:
                pid="MH0"+str(30+i*4+int(weekly)*2+int(before));day=2;sid=course(pid,day,540,600)
                if before:attend(pid,sid,day,"full")
                manager();tab(v,"leave");act(v,"teamLeave");v.locator("#chooseLeaveStaff").select_option(pid)
                v.locator("#leaveType").select_option(category)
                if weekly:v.locator("#weekHours").fill("35")
                else:
                    v.locator("#leaveDateMode").select_option("dates")
                    v.locator("#leaveFrom").fill(iso(day));v.locator("#leaveTo").fill(iso(day));v.locator("#lh0").fill("4")
                commit(v)
                if not before:attend(pid,sid,day,"full")
                training(sid,day)
                warning=v.locator("#drawer .impact").filter(has_text="09:00–10:00")
                for t in [names[pid],category,"Wed 2 Dec"]:expect(warning).to_contain_text(t)
                payroll(pid);expect(v.locator('[data-action="closePay"]')).to_be_disabled()
                v.locator("#pendingTraining summary").click()
                for t in [names[pid],category,"Wed 2 Dec","09:00–10:00"]:expect(v.locator("#pendingTraining")).to_contain_text(t)
                saved=state();assert category in decision("close",422,start=0,weeks=4)["error"] and state()==saved
                issue(0);cell=issued(pid,day);expect(cell).to_contain_text("Unavailable");expect(cell).not_to_contain_text(category)
                attend(pid,sid,day,"absent");issue(0)
                cell=issued(pid,day);expect(cell).to_contain_text("Unavailable");expect(cell).not_to_contain_text("Attended")
                expect(cell).not_to_contain_text(category)
                total=35 if weekly else 4
                values={1:total,4:0,5:0,7+i:total};report(pid,values);resolved[pid]=values
                audit("attendance",pid,"completed","rowan.ellis",sid)
    print("PASS MHR-094 four booking/category combinations in both entry orders, private reissues, sign-off refusals and open payroll, attendance audit detail and CSV",flush=True)

    pid="MH039";s=alloc(pid,27,"Night",1230,0)
    def adjust():
        payroll(pid);v.locator(f'[data-actual="{s["id"]}"]').click()
    adjust();v.locator("#actStart").fill("08:00");v.locator("#actEnd").fill("12:00")
    v.locator("#actualDay").select_option("28");v.locator("#adjustReason").fill("Confirmed duty");commit(v)
    adjust();v.locator("#category").select_option("Sick leave");v.locator("#adjustReason").fill("Whole assignment");commit(v)
    sid=course(pid,28,600,840);attend(pid,sid,28,"absent")
    payroll(pid);act(v,"closePay");commit(v);frozen=state()["ledger"]["closed"]
    for member,values in resolved.items():report(member,values,version="4/1")
    report(pid,{1:3.5,4:0,9:3.5},4,"4/1")
    attend(pid,sid,28,"partial","13:00","14:00")
    for mode,start,end in [("partial","11:00","12:00"),("full",None,None)]:
        baseline=state();attend(pid,sid,28,mode,start,end,locked=True);assert state()==baseline
    bad=audit("attendance",pid,"blocked","rowan.ellis",sid,first=iso(27),last=iso(27))
    assert len(bad)==2 and all(r["explanation"]=="Payroll locked" for r in bad)
    dayrows=audit("attendance",pid,"blocked","rowan.ellis",sid,first=iso(28),last=iso(28))
    assert {r["id"] for r in bad}=={r["id"] for r in dayrows}
    done=audit("attendance",pid,"completed","rowan.ellis",sid,first=iso(28),last=iso(28))
    assert len(done)==2
    issue(4);cell=issued(pid,28)
    for t in ["Unavailable","08:00–12:00","Attended","13:00–14:00"]:expect(cell).to_contain_text(t)
    decision("payrollWindow",start=4,length=4)
    report(pid,{1:1,4:0,5:1,9:0});payroll(pid);act(v,"closePay");commit(v)
    report(pid,{1:1,4:0,5:1,9:0},version="8/1");report(pid,{1:3.5,4:0,5:0,9:3.5},4,"4/1")
    assert frozen in state()["ledger"]["periods"]
    if old:assert old in state()["ledger"]["publications"]
    print("PASS MHR-097 13:00–14:00 allowed, 11:00–12:00 and full attendance blocked, both searchable dates and audit CSV; 3.5 sick and 1 training in original and next signed handovers. MHR-094 signed totals.",flush=True)
