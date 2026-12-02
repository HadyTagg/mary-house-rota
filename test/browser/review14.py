"""Weekly leave, handover teams, interrupted Night headcounts and credit-only audit links."""
from tab_controls import tab_control
import csv
import json
from datetime import date,timedelta
from playwright.sync_api import expect
from upgrade import prepare_source

def iso(day):
    return (date(2026,11,30)+timedelta(days=day)).isoformat()

def prepare(env,root):
    prepare_source(env,root,"0fe2a0912e4ae720e35642f0f1301c2c51a4f418","""
import {database} from "./db.mjs";
const db=await database(),actor="fictional.manager";
const decide=async(type,fields)=>db.decision({type,...fields,rev:(await db.read()).ledger.rev},actor);
try {
  const rn="Registered nurse", p=(await db.read()).people.find(p=>p.id==="MH003");
  await decide("profile",{person:p.id,name:p.name,role:rn,roleDay:0,sex:"Female"});
  for (const band of ["Early","Late","Daily","Night"])
    await decide("target",{band,day:0,counts:{[rn]:1},...(["Early","Late"].includes(band)?{female:{minimum:1,roles:[rn]}}:{})});
  const s=await db.save({person:"MH040",day:83,kind:"Night",parts:[[1230,0]]},actor);
  await decide("booking",{person:s.person,week:12,category:"Compassionate leave",weekMinutes:2100});
  await decide("actual",{id:s.id,category:"Care worked",actualDay:84,start:660,end:900,minutes:240,reason:"Observed"});
  await decide("close",{start:8,weeks:12});
} finally {await db.close();}
""")

def run(page,staff,base,manager,api,state,decision,allocation,payroll,report,publish,act,tab,commit):
    from findings import check_report
    role="Registered nurse"
    names={p["id"]:p["name"] for p in state()["people"]}
    def booking(pid):
        return next(b for b in state()["ledger"]["bookings"] if b["person"]==pid)
    def dayview(day):
        manager(day//7);page.locator(f'thead [data-day="{day}"]').click()
    def issued(pid,day):
        staff.goto(base+"/planner?week="+str(day//7))
        return staff.locator(".personrow").filter(has_text=names[pid]).locator("td").nth(day%7)
    def issue(week):
        manager(week);publish();return state()["ledger"]["publications"][-1]
    def handover(pid,week,values,version=None):
        manager();payroll(pid)
        if version:tab_control(page, "handoverChoice").select_option(version)
        check_report(page,values,week)
    def edit_booking(pid,action):
        b=booking(pid);manager(b["week"]);tab(page,"leave")
        page.locator(f'[data-{action}="{b["id"]}"]').click()
    def adjust(s):
        manager();payroll(s["person"]);page.locator(f'[data-actual="{s["id"]}"]').click()
    def corrected(s,day):
        adjust(s);page.locator("#noWork").uncheck();page.locator("#actStart").fill("11:00");page.locator("#actEnd").fill("15:00")
        page.locator("#actualDay").select_option(str(day));page.locator("#adjustReason").fill("Fictional observed duty")
    def weekly(pid,week,category,count):
        manager(week);tab(page,"leave");act(page,"teamLeave");page.locator("#chooseLeaveStaff").select_option(pid)
        page.locator("#leaveType").select_option(category)
        expect(page.locator("#weekShiftSummary")).to_contain_text(str(count)+" booked shift")
        page.locator("#weekHours").fill("35");commit(page)
    def daily(day,count):
        dayview(day);selector=".impact" if count else ".issue-card"
        expect(page.locator("#drawer "+selector).filter(has_text="Daily cover")).to_contain_text(f"{count} of 1")
        manager(day//7);tab(page,"checks")
        label=(date(2026,11,30)+timedelta(days=day)).strftime("%a %-d %b")
        expect(page.locator("#content "+selector).filter(has_text=label).filter(has_text="Daily cover")).to_contain_text(f"{count} of 1")
        snap=issue(day//7)
        assert [g["have"] for g in snap["dailyMet"]+snap["gaps"] if g["role"]==role and g["day"]==day and g["band"]=="Daily"]==[count]
    old=state()["ledger"]["closed"]
    assert "Compassionate leave" in decision("close",422,start=12,weeks=16)["error"]
    decision("unlock",weeks=12,version=1,reason="Reconcile weekly time off")
    assert "Compassionate leave" in decision("close",422,start=8,weeks=12,resignVersion=1)["error"]
    before=state();edit_booking("MH040","booking");page.locator("#weekHours").fill("34");act(page,"commitDecision")
    expect(page.locator("#decisionError")).to_contain_text("conflicts with Compassionate leave")
    assert state()==before
    edit_booking("MH040","cancelbooking");commit(page)
    decision("close",start=8,weeks=12,resignVersion=1);decision("close",start=12,weeks=16)
    assert old in state()["ledger"]["periods"]
    decision("payrollWindow",start=0,length=4)
    handover("MH040",4,{1:4,4:4},"12/1");handover("MH040",4,{1:4,4:4},"12/2");handover("MH040",1,{1:0,7:0},"16/1")
    leaves=[]
    for pid,week,category,col in [("MH001",1,"Compassionate leave",7),("MH002",2,"Maternity leave",8)]:
        day=week*7;s=allocation(pid,day-1,1230,0,"Night");weekly(pid,week,category,0);corrected(s,day)
        before=state();act(page,"commitDecision")
        for value in [names[pid],s["id"],booking(pid)["id"],category]:
            expect(page.locator("#decisionError")).to_contain_text(value)
        assert state()==before
        page.locator("#noWork").check();commit(page)
        daily(day,0);cell=issued(pid,day);expect(cell).to_contain_text("Unavailable");expect(cell).not_to_contain_text(category)
        edit_booking(pid,"cancelbooking");commit(page);corrected(s,day);commit(page)
        daily(day,1);expect(issued(pid,day)).to_contain_text("11:00–15:00")
        handover(pid,week,{1:4,4:4,col:0})
        weekly(pid,week,category,1);daily(day,0);expect(issued(pid,day)).to_contain_text("Unavailable")
        leaves.append((pid,week,s,col))
    print("PASS MHR-084 both leave categories and entry orders, zero/one RN, private staff issues, reviewed contradiction across adjacent periods, rejected amendment, unlock/re-sign and old PDF",flush=True)

    nurse="MH003"
    for day in [0,1,2,3]:
        if day==1:allocation(nurse,day,840,1080,"Custom");continue
        if day==2:
            s=api("shift",dict(person=nurse,day=day,kind="Split",parts=[[480,540],[780,1080]]));adjust(s)
            page.locator("#actStart2").fill("14:00")
        else:
            s=allocation(nurse,day,780,840 if day==0 else 855,"Custom");adjust(s)
            page.locator("#actStart").fill("14:00");page.locator("#actEnd").fill("18:00")
        page.locator("#adjustReason").fill("Confirmed handover start");commit(page)
    s=allocation(nurse,4,720,1080,"Custom");adjust(s);page.locator("#actStart").fill("13:00");page.locator("#actEnd").fill("18:00")
    page.locator("#adjustReason").fill("Confirmed earlier duty");commit(page)
    def sickness(s,day,start,end):
        manager(s["day"]//7);page.locator(f'[data-edit="{s["id"]}"]').first.click()
        page.locator("[data-sickness]").click();page.locator("#sickMode").select_option("part")
        if page.locator("#sickDate").count():page.locator("#sickDate").select_option(str(day))
        page.locator("#sickTime").fill(start);page.locator("#sickEnd").fill(end);commit(page)
    sickness(s,4,"13:45","14:15")
    snapshot=issue(0)
    for day in range(5):
        label=(date(2026,11,30)+timedelta(days=day)).strftime("%a %-d %b")
        expected="Early" if day<4 else "Late"
        for tick in range(840 if day<4 else 855,870):
            gaps=[g for g in snapshot["gaps"] if g["day"]==day and g["start"]<=tick<g["end"] and g["band"] in ("Early","Late")]
            assert sorted((g["band"],g.get("check") or g["role"]) for g in gaps)==sorted([(expected,"female"),(expected,role)])
        dayview(day)
        for view in ["#drawer","#content"]:
            if view=="#content":manager();tab(page,"checks")
            for gap in ["Registered Nurse needed","Female staff needed"]:
                cards=page.locator(view+" .issue-card").filter(has_text=gap).filter(has_text=label)
                if day<4:
                    expect(cards.filter(has_text="Early").filter(has_text="14:30")).to_contain_text("0 of 1")
                    expect(cards.filter(has_text="Late")).to_contain_text("18:00–21:00")
                else:
                    expect(cards.filter(has_text="Late").filter(has_text="14:00–14:30")).to_contain_text("0 of 1")
        cell=issued(nurse,day)
        expect(cell).to_contain_text("14:00–18:00" if day<4 else "14:15–18:00")
    # 4 + 4 + 5 + 4 + (5 minus 0.5) actual care hours.
    pay={1:22,4:21.5,9:0.5};handover(nurse,1,pay)
    print("PASS MHR-085 corrected/direct Custom and corrected Split, female and RN minima on both screens and issued gaps, corrected return retains Early",flush=True)

    night=allocation("MH004",20,1230,480,"Night")
    daily(20,1);daily(21,0);original=state()["ledger"]["publications"][-2:]
    sickness(night,21,"03:00","04:00");daily(20,1);daily(21,0)
    dayview(21)
    expect(page.locator(".dayline").filter(has_text=names["MH004"])).to_contain_text("00:00–03:00 / 04:00–08:00")
    expect(page.locator(".issue-card").filter(has_text="03:00–04:00").filter(has_text="Night")).to_contain_text("0 of 1")
    expect(issued("MH004",20)).to_contain_text("04:00–08:00");expect(issued("MH004",21)).not_to_contain_text("Night")
    assert all(pub in state()["ledger"]["publications"] for pub in original)
    sickpay={1:11.5,4:10.5,9:1}
    handover("MH004",3,sickpay);handover("MH004",4,{1:0,4:0,9:0})
    for pid,w,s,col in leaves:
        handover(pid,w,{1:0,4:0,col:0});handover(pid,w+1,{1:35,4:0,col:35})
    manager();payroll(nurse);act(page,"closePay");commit(page)
    handover(nurse,1,pay,"4/1");handover("MH004",3,sickpay,"4/1")
    for pid,w,s,col in leaves:
        handover(pid,w,{1:0,4:0,col:0},"4/1");handover(pid,w+1,{1:35,4:0,col:35},"4/1")
    decision("unlock",weeks=4,version=1,reason="Confirm work for both recipients")
    for pid,w,s,col in leaves:
        edit_booking(pid,"cancelbooking");commit(page)
        daily(w*7,1);expect(issued(pid,w*7)).to_contain_text("11:00–15:00")
    decision("close",start=0,weeks=4,resignVersion=1)
    for pid,w,s,col in leaves:
        handover(pid,w,{1:4,4:4,col:0},"4/2");handover(pid,w+1,{1:0,4:0,col:0},"4/2")
        handover(pid,w+1,{1:35,4:0,col:35},"4/1")
    print("PASS MHR-086 one Sunday start, Monday zero after return, precise Night gap and reloaded staff rota; 10.5 care plus 1 sick in open/signed PDFs and MHR-084 re-signed outcomes",flush=True)

def credit_audit(page,view,signer,signview,navigate,request,decision):
    from findings import act,tab,commit
    pid="MH010";day=35
    s=request(page,"shift",dict(person=pid,day=day,kind="Custom",parts=[[480,720]]))
    decision("payrollWindow",start=5,length=4)
    navigate(page,"/manager?week=5");tab(view,"leave");act(view,"teamLeave")
    view.locator("#chooseLeaveStaff").select_option(pid);view.locator("#leaveDateMode").select_option("dates")
    view.locator("#leaveChoice0").select_option("work");view.locator("#lh0").fill("4")
    navigate(signer,"/manager?week=5");tab(signview,"payroll");act(signview,"closePay");commit(signview)
    before=request(page,"rota")
    act(view,"commitDecision");expect(view.locator("#decisionError")).to_contain_text("Another manager")
    assert request(page,"rota")==before
    credit=dict(day=day,shift=None,creditShift=s["id"],start=None,end=None,leave=240)
    locked=decision("booking",422,person=pid,category="Annual leave",rows=[credit])
    assert "lock" in locked["error"].lower() and request(page,"rota")==before
    def search(filters):
        navigate(page,"/audit")
        for key,value in dict(action="booking",outcome="blocked",**filters).items():
            field=view.locator('[name="'+key+'"]')
            if key=="outcome":field.select_option(value)
            else:field.fill(value)
        view.locator("#auditFilters button").click()
        expect(view.locator("#auditStatus")).to_have_text("Page 1 · 2 events")
        events={}
        for row in view.locator(".audit-row").all():
            row.locator("summary").click();pre=row.locator("pre");expect(pre).to_contain_text('"id"')
            e=json.loads(pre.inner_text());events[e["id"]]=e
            assert e["record"]==s["id"] and e["scope"]["shifts"]==[s["id"]] and e["spans"]==[[day,day]]
            assert e["actor"]["username"]=="rowan.ellis" and e["people"]==[pid]
        with page.expect_download() as download:view.locator("#auditExport").click()
        with open(download.value.path(),encoding="utf-8-sig") as file:rows=list(csv.DictReader(file))
        assert {r["id"] for r in rows}==set(events) and len(rows)==2
        for r in rows:
            e=events[r["id"]]
            assert r["record"]==s["id"] and json.loads(r["actor"])==e["actor"] and r["explanation"]==e["explanation"]
        return {e["explanation"]:e["id"] for e in events.values()}
    by_person=search(dict(person=pid,first=iso(day),last=iso(day)))
    by_shift=search(dict(q=s["id"]))
    assert by_shift==by_person and set(by_shift)=={"Stale revision","Payroll locked"}
    # Ordinary time-off request uses the other association field.
    decision("booking",422,person=pid,category="Annual leave",rows=[dict(day=day,shift=s["id"],start=480,end=720)])
    matches=request(page,"audit",dict(person=pid,q=s["id"],action="booking",outcome="blocked",export=True))["rows"]
    assert len(matches)==3 and all(e["record"]==s["id"] for e in matches)
    page.reload();assert request(page,"rota")==before
    print("PASS MHR-087 stale work-and-credit form, locked credit and time-off control, employee/date and shift searches, export IDs, actor/reason, saved duty and signed report",flush=True)
