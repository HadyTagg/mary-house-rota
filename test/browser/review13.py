"""Dated week leave, standalone time off, rejected week searches and staff role filters."""
from findings import open_audit_filters, open_audit_record
from tab_controls import tab_control
import csv
import json
from datetime import date,datetime,timedelta
from zoneinfo import ZoneInfo
from playwright.sync_api import expect
from review3 import audit_csv
from upgrade import prepare_source

def next_future_week():
    today = datetime.now(ZoneInfo("Europe/London")).date()
    return max(0, (today - date(2026,11,30)).days // 7 + 1)

def iso(day):
    return (date(2026,11,30)+timedelta(days=day)).isoformat()

def prepare(env,root):
    prepare_source(env,root,"cce12d84103b165543aacf3c2699b6d3dac14522","""
import {database} from "./db.mjs";
const db=await database(), actor="fixture.manager";
const decide=async(type,fields)=>db.decision({type,...fields,rev:(await db.read()).ledger.rev},actor);
try {
  for (const [person,day] of [["MH040",58],["MH041",86]]) {
    await decide("booking",{person,category:"Compassionate leave",rows:[{day,leave:240}]});
    const s=await db.save({person,day:day-1,kind:"Night",parts:[[1230,0]]},actor);
    await decide("actual",{id:s.id,category:"Care worked",actualDay:day,start:660,end:900,minutes:240,reason:"Observed"});
  }
  await decide("close",{start:8,weeks:12});
} finally {await db.close();}
""")

def run(page,staff,base,manager,api,state,decision,allocation,payroll,report,publish,act,tab,commit):
    from findings import check_report
    names={p["id"]:p["name"] for p in state()["people"]}
    comp="Compassionate leave"
    def person_booking(pid):
        return next(b for b in state()["ledger"]["bookings"] if b["person"]==pid)
    def leave(pid,day):
        manager(day//7);tab(page,"leave");act(page,"teamLeave")
        page.locator("#chooseLeaveStaff").select_option(pid);page.locator("#leaveType").select_option(comp)
    def weekly(pid,day,count):
        leave(pid,day);page.locator("#leaveWeekStart").fill(iso(day))
        expect(page.locator("#weekShiftSummary")).to_contain_text(str(count)+" booked shift")
        page.locator("#weekHours").fill("35");commit(page)
    def cancel(pid,day):
        b=person_booking(pid)
        manager(day//7);tab(page,"leave");page.locator(f'[data-cancelbooking="{b["id"]}"]').click();commit(page)
    def adjust(s):
        manager();payroll(s["person"]);page.locator(f'[data-actual="{s["id"]}"]').click()
    def set_times(s,day,save=True):
        adjust(s);page.locator("#noWork").uncheck();page.locator("#actStart").fill("11:00");page.locator("#actEnd").fill("15:00")
        page.locator("#actualDay").select_option(str(day));page.locator("#adjustReason").fill("Fictional observed duty")
        if save:commit(page)
    def cover(day,count,pid,text):
        w=day//7
        manager(w);page.locator(f'thead [data-day="{day}"]').click()
        selector=".impact" if count else ".issue-card"
        expect(page.locator("#drawer "+selector).filter(has_text="Daily cover")).to_contain_text(f"{count} of 1")
        if text:expect(page.locator(".dayline").filter(has_text=names[pid])).to_contain_text(text)
        manager(w);tab(page,"checks")
        label=(date(2026,11,30)+timedelta(days=day)).strftime("%a %-d %b")
        expect(page.locator("#content "+selector).filter(has_text=label).filter(has_text="Daily cover")).to_contain_text(f"{count} of 1")
        manager(w);publish()
        snap=state()["ledger"]["publications"][-1]
        assert [g["have"] for g in snap["gaps"]+snap["dailyMet"] if g["band"]=="Daily" and g["day"]==day and g["role"]=="Registered nurse"]==[count]
        staff.goto(base+"/planner?week="+str(w))
        cell=staff.locator(".personrow").filter(has_text=names[pid]).locator("td").nth(day%7)
        expect(cell).to_contain_text("11:00–15:00" if count else "Unavailable")
        expect(cell).not_to_contain_text(comp)
    def handover(pid,care,leave,week=1,version=None):
        manager();payroll(pid)
        if version:tab_control(page, "handoverChoice").select_option(version)
        check_report(page,{1:care+leave,4:care,7:leave},week)
    old=state()["ledger"]["closed"]
    handover("MH040",4,4,version="12/1")
    assert comp in decision("close",422,start=12,weeks=16)["error"]
    decision("unlock",weeks=12,version=1,reason="Review contradictory legacy records")
    error=decision("close",422,start=8,weeks=12,resignVersion=1)["error"]
    assert names["MH040"] in error and comp in error and person_booking("MH040")["id"] in error
    decision("target",day=0,band="Daily",counts={"Registered nurse":1})
    cancel("MH040",58)
    decision("close",start=8,weeks=12,resignVersion=1)
    handover("MH040",4,0,version="12/2");handover("MH040",4,4,version="12/1")
    assert old in state()["ledger"]["periods"]
    decision("payrollWindow",start=0,length=4)
    pid="MH001"
    night=allocation(pid,6,1230,480,"Night");set_times(night,7)
    weekly(pid,0,0);cover(7,1,pid,"11:00–15:00");handover(pid,4,35);cancel(pid,0)
    original_issue=state()["ledger"]["publications"][-1]
    weekly(pid,7,1)
    assert [r["day"] for r in person_booking(pid)["rows"] if r.get("shift")==night["id"]]==[7]
    cover(7,0,pid,"No confirmed interval")
    ctl=allocation("MH030",7,660,900,"Custom");weekly(ctl["person"],7,1)
    _,event=audit_csv(page,base,"booking",person=pid,first=iso(7),last=iso(7),q=night["id"],outcome="completed")
    assert event["actor"]["username"]=="rowan.ellis"
    for p in [pid,ctl["person"]]:
        handover(p,0,0);handover(p,0,35,2)
    print("PASS MHR-080 corrected vs preceding week, dated count, ordinary Monday control, Day, Staffing checks, publication, open PDFs and audit",flush=True)

    nurse="MH002"
    leave(nurse,2);page.locator("#leaveDateMode").select_option("dates")
    page.locator("#leaveFrom").fill(iso(2));page.locator("#leaveTo").fill(iso(2))
    expect(page.locator("#leaveRows")).to_contain_text("No linked shift");page.locator("#lh0").fill("4");commit(page)
    duty=allocation(nurse,1,1230,0,"Night")
    # Confirming Tuesday through midnight stops exactly where Wednesday's reservation begins.
    adjust(duty)
    page.locator("#actStart").fill("20:30");page.locator("#actEnd").fill("00:00");page.locator("#actualDay").select_option("1")
    page.locator("#adjustReason").fill("Tuesday only");commit(page)
    set_times(duty,2,False);before=state()
    act(page,"commitDecision")
    for value in [duty["id"],person_booking(nurse)["id"],names[nurse],comp,"No hours worked"]:expect(page.locator("#decisionError")).to_contain_text(value)
    assert state()==before
    page.locator("#noWork").check();commit(page)
    cover(2,0,nurse,None);handover(nurse,0,4)
    _,event=audit_csv(page,base,"actual",person=nurse,first=iso(2),last=iso(2),q=duty["id"],outcome="blocked")
    assert event["spans"]==[[1,2]] and event["explanation"]=="Work overlaps booked time off" and event["scope"]["booking"]==person_booking(nurse)["id"]
    manager();payroll(nurse);act(page,"closePay");commit(page)
    for p in [pid,ctl["person"]]:
        handover(p,0,0,version="4/1");handover(p,0,35,2,"4/1")
    handover(nurse,0,4,version="4/1")
    frozen=state()["ledger"]["closed"]
    decision("unlock",weeks=4,version=1,reason="Fictional confirmed return")
    cancel(nurse,2);set_times(duty,2);cover(2,1,nurse,"11:00–15:00")
    cancel(pid,7);cover(7,1,pid,"11:00–15:00")
    handover(pid,4,0);handover(nurse,4,0)
    decision("close",start=0,weeks=4,resignVersion=1)
    handover(nurse,4,0,version="4/2");handover(pid,4,0,version="4/2")
    handover(nurse,0,4,version="4/1")
    assert frozen in state()["ledger"]["periods"] and original_issue in state()["ledger"]["publications"]
    print("PASS MHR-080/081 cancellation, restored times, zero and four-hour RN outcomes, historical open/sign/unlock controls, signed PDFs, immutable prior issue and handovers",flush=True)

def with_accounts(browser,url,password,scenario, *, fixed_time=None):
    """Exercise separate manager and staff sessions on PostgreSQL or the phone preview."""
    from findings import login,launch_browser
    phone=password is None
    context=browser.new_context(viewport={"width":390 if phone else 1440,"height":844})
    clients=[]
    def open_page(separate=False):
        if separate and not phone:
            client=launch_browser(browser.browser_type)
            clients.append(client)
            page=client.new_page()
        else:page=context.new_page()
        if fixed_time:
            page.clock.set_fixed_time(fixed_time)
        page.set_default_timeout(7000)
        page.goto(url)
        return page,page.frame_locator("iframe") if phone else page
    def navigate(page,path):
        if phone:page.evaluate("p=>MarySimulator.navigate(p)",path)
        else:page.goto(url+path)
    def request(page,route,body=None,expected=200):
        if phone:
            status,result=page.evaluate("""async ([route,body])=>{
              const r=await MarySimulator.fetch('/api/'+route,body ? {body:JSON.stringify(body)} : {});
              return [r.status,await r.json()];
            }""",[route,body])
        else:
            r=page.request.get(url+"/api/"+route) if body is None else page.request.post(url+"/api/"+route,data=body)
            status,result=r.status,r.json()
        assert status==expected,(status,expected,result)
        return result
    page,v=open_page()
    login(v,"rowan.ellis",password or "Rowan-Demo-26")
    expect(v.locator(".personrow")).to_have_count(50)
    def decision(kind,expected=200,**fields):
        return request(page,"decision",dict(type=kind,rev=request(page,"rota")["ledger"]["rev"],**fields),expected)
    def account(pid,username,access):
        response=request(page,"accounts",dict(action="create",person=pid,username=username,access=access))
        other,view=open_page(separate=True);login(view,username,response["temporaryPassword"])
        expect(view.locator("h1")).to_have_text("Set your password")
        view.locator("#password").fill("Fictional-Test-Password-26");view.locator("#loginForm button").click()
        expect(view.locator("#jumpWeek")).to_be_visible()
        return other,view
    signer,signview=account("MH048","fixture.signer","Manager")
    reader,staff=account("MH050","fixture.reader","Staff")
    try:
        scenario(page,v,signer,signview,reader,staff,navigate,request,decision)
    finally:
        for p in [signer,reader,page]:p.close()
        context.close()
        for client in clients:client.close()

def audit_and_filters(browser,url,password=None):
    with_accounts(browser,url,password,filter_checks)

def filter_checks(page,v,signer,signview,reader,staff,navigate,request,decision):
    from findings import act,tab,commit
    role="Registered nurse";name=next(p["name"] for p in request(page,"rota")["people"] if p["id"]=="MH001")
    for week in [0,1]:
        request(page,"shift",dict(person="MH001",day=week*7,parts=[[660,900]],kind="Custom"))
        if week:decision("role",id=role,name="Nurse Team",archived=False)
        navigate(page,"/manager?week="+str(week));expect(v.locator(".personrow")).to_have_count(50)
        act(v,"publish");v.locator("#pubReason").fill("Issue fictional staff week");commit(v)
    navigate(reader,"/planner?week=0")
    staff.locator("#role").select_option("Registered Nurse")
    count=staff.locator(".personrow").count();assert 0<count<50
    staff.locator("#jumpWeek").fill(iso(7))
    expect(staff.locator("#role")).to_have_value("");expect(staff.locator(".personrow")).to_have_count(50)
    expect(staff.locator(".personrow").filter(has_text=name)).to_contain_text("11:00–15:00")
    staff.locator("#role").select_option("Nurse Team");expect(staff.locator(".personrow")).to_have_count(count)
    staff.locator("#find").fill(name);expect(staff.locator(".personrow")).to_have_count(1)
    expect(staff.locator(".personrow")).to_contain_text("11:00–15:00")
    staff.locator("#find").fill("");staff.locator("#prev").click()
    expect(staff.locator("#role")).to_have_value("");expect(staff.locator(".personrow")).to_have_count(50)
    staff.locator("#role").select_option("Registered Nurse");staff.locator("#next").click()
    expect(staff.locator("#role")).to_have_value("");expect(staff.locator(".personrow")).to_have_count(50)
    print("PASS MHR-083 date picker and arrows, 50 names, renamed nurse duty, available role and name search",flush=True)

    category="Compassionate leave"
    decision("booking",person="MH003",category=category,week=5,weekMinutes=2100)
    old=next(b for b in request(page,"rota")["ledger"]["bookings"] if b["person"]=="MH003")
    decision("payrollWindow",start=1,length=4)
    navigate(page,"/manager?week=1");tab(v,"leave");act(v,"teamLeave")
    v.locator("#chooseLeaveStaff").select_option("MH004");v.locator("#leaveType").select_option(category)
    v.locator("#weekHours").fill("35")
    navigate(signer,"/manager?week=1");tab(signview,"payroll");act(signview,"closePay");commit(signview)
    snapshot=request(page,"rota")
    assert snapshot["ledger"]["closed"]["start"]==1 and snapshot["ledger"]["closed"]["weeks"]==5
    act(v,"commitDecision");expect(v.locator("#decisionError")).to_contain_text("Another manager")
    assert request(page,"rota")==snapshot
    for who,more in [("MH002",{}),("MH003",{"id":old["id"]})]:
        error=decision("booking",422,person=who,category=category,week=1,weekMinutes=2100,**more)
        assert "lock" in error["error"].lower() and request(page,"rota")==snapshot
    page.reload()
    assert request(page,"rota")==snapshot
    for pid,dates,reason in [("MH002",[[7,13]],"Payroll locked"),("MH003",[[7,13],[35,41]],"Payroll locked"),
                             ("MH004",[[7,13]],"Stale revision")]:
        filters=dict(person=pid,outcome="blocked",action="booking")
        navigate(page,"/audit")
        open_audit_filters(v)
        for key,value in filters.items():
            field=v.locator('[name="'+key+'"]')
            if key=="outcome":field.select_option(value)
            else:field.fill(value)
        ids=set()
        for lo,hi in dates:
            for day in range(lo,hi+1):
                v.locator('[name="first"]').fill(iso(day));v.locator('[name="last"]').fill(iso(day))
                v.locator("#auditFilters button").click()
                expect(v.locator("#auditStatus")).to_have_text("Page 1 · 1 event")
                row=v.locator(".audit-row");expect(row).to_have_count(1)
                open_audit_record(row);detail=row.locator("pre");expect(detail).to_contain_text('"id"')
                event=json.loads(detail.inner_text());ids.add(event["id"])
                with page.expect_download() as download:v.locator("#auditExport").click()
                with open(download.value.path(),encoding="utf-8-sig") as file:rows=list(csv.DictReader(file))
                expect(v.locator("#auditStatus")).to_have_text("1 event exported." if page.url.startswith("file:") or page.locator("iframe").count() else "CSV download requested.")
                assert len(rows)==1 and rows[0]["id"]==event["id"]
                assert json.loads(rows[0]["actor"])==event["actor"] and event["actor"]["username"]=="rowan.ellis"
                assert json.loads(rows[0]["people"])==event["people"]==[pid]
                assert event["spans"]==json.loads(rows[0]["spans"])==dates and event["explanation"]==rows[0]["explanation"]==reason
        assert len(ids)==1
        for day in [6,14,24,34,42]:
            assert not request(page,"audit",dict(filters,first=iso(day),last=iso(day),export=True))["rows"]
    print("PASS MHR-082 all seven dates of new, moved and stale requests, disjoint source week, manager attribution, audit detail/downloaded CSV, atomic refusals",flush=True)
    from review14 import credit_audit
    credit_audit(page,v,signer,signview,navigate,request,decision)
