"""Manager and staff acceptance for MHR-060–065 with PostgreSQL and rendered handovers."""
from tab_controls import tab_control
from datetime import date,timedelta
from playwright.sync_api import expect
from review3 import audit_csv
from upgrade import prepare_source


def prepare(env,root):
    prepare_source(env,root,"af8f73d7be8674f9cc184e1ee81841a2f5138fa8","""
import {database} from './db.mjs';
import {validate} from './public/core.js';
const db=await database();
try {
  for(const [day,person,parts] of [[6,"MH033",[[1230,1410],[60,480]]],[2,"MH034",[[480,600],[720,840]]]]) {
    const s=await db.save({day,person,kind:"Split",parts},"fixture.manager");
    validate(await db.read(),{...s,status:"Requested"});
    await db.pool.query("UPDATE mh_shift SET status='Requested' WHERE id=$1",[s.id]);
  }
  for(const week of [0,1]) await db.decision({type:"publish",week,reason:"Original issue",rev:(await db.read()).ledger.rev},"fixture.manager");
} finally {await db.close();}
""")


def run(page,staff,base,manager,api,state,decision,allocation,payroll,report,publish,act,tab,commit):
    names={p["id"]:p["name"] for p in state()["people"]}
    def iso(d):return str(date(2026,11,30)+timedelta(days=d))
    def grid(view,person,day):
        return view.locator(".personrow").filter(has_text=names[person]).locator("td").nth(day%7)
    def staffcell(person,day):
        staff.goto(base+"/planner?week="+str(day//7));return grid(staff,person,day)
    def dayview(day):
        manager(day//7);page.locator(f'thead [data-day="{day}"]').click()
    def line(person):return page.locator(".dayline").filter(has_text=names[person])
    def issue(week):manager(week);publish()
    def split(person,day=6,parts=None):
        return api("shift",dict(person=person,day=day,kind="Split",parts=parts or [[1230,1410],[60,480]]))
    def edit(s,day=None):
        day=s["day"] if day is None else day
        manager(day//7);grid(page,s["person"],day).locator('[data-edit="'+s["id"]+'"]').first.click()
    def adjust(s):
        manager();payroll(s["person"]);page.locator('[data-actual="'+s["id"]+'"]').click()
    def actual(s,start,end):
        decision("actual",id=s["id"],category="Care worked",minutes=end-start,start=start,end=end,reason="Fictional confirmation")
    def pay(person,figures,signed=False):
        manager();payroll(person)
        if signed:tab_control(page, "handoverChoice").select_option("4/1")
        report(figures)
        assert [float(r.locator("td").nth(1).inner_text()) for r in page.locator(".payScroll tbody tr").all()]==[figures[1],0,0,0]
    decision("payrollWindow",start=0,length=4)
    historical=state()["ledger"]["publications"]
    expect(staffcell("MH033",7)).not_to_contain_text("Requested")
    req=next(s for s in state()["shifts"] if s["person"]=="MH033")
    issue(0);issue(1)
    for person,day in [("MH033",6),("MH033",7),("MH034",2)]:
        expect(staffcell(person,day)).to_contain_text("Requested")
        dayview(day);expect(line(person)).to_contain_text("No confirmed interval")
        pay(person,{1:0,4:0})
    edit(req);act(page,"save");expect(page.locator("#drawer")).to_be_hidden()
    issue(0);issue(1)
    for day,work in [(6,"20:30–23:30"),(7,"01:00–08:00")]:
        expect(staffcell("MH033",day)).not_to_contain_text("Requested")
        dayview(day);expect(line("MH033")).to_contain_text(work)
    assert state()["ledger"]["publications"][:2]==historical
    pay("MH033",{1:10,4:10})
    print("PASS MHR-065 reviewed-build requests, both dates, same-day control, previous issue, manager allocation and pay",flush=True)

    decision("target",band="Early",day=0,counts={"Registered nurse":1})
    s=allocation("MH001",0);actual(s,450,870)
    original=state()
    for save in [False,True]:
        edit(s);page.locator("#end0").fill("14:15")
        for note in ["Attendance needs review","07:30–14:30","0 of 1"]:
            expect(page.locator("#impact")).to_contain_text(note)
        if save:
            act(page,"save");expect(page.locator("#drawer")).to_be_hidden()
        else:
            page.once("dialog",lambda dialog:dialog.accept());act(page,"close")
            assert state()==original
            dayview(0);expect(page.locator(".issue-card")).to_have_count(0)
    dayview(0);expect(line("MH001")).to_contain_text("Attendance times unresolved")
    expect(page.locator(".issue-card")).to_contain_text("07:30–14:30")
    manager();tab(page,"checks");expect(page.locator(".issue-card").first).to_contain_text("07:30–14:30")
    adjust(s);page.locator("#actStart").fill("07:30");page.locator("#actEnd").fill("14:30")
    page.locator("#adjustReason").fill("Confirmed attendance");commit(page)
    dayview(0);expect(page.locator(".issue-card")).to_have_count(0)
    print("PASS MHR-061 projected review and RN shortfall, cancel, save, Day, Staffing checks and reconfirmation",flush=True)

    for day,covered in [(1,False),(2,True)]:
        shift=allocation("MH001",day,600,720,"Custom");actual(shift,600,840)
        allocation("MH002",day,450,720);allocation("MH003",day,840,870)
        if covered:allocation("MH004",day,720,840,"Custom")
        dayview(day);expect(page.locator(".issue-card")).to_have_count(0)
        adjust(shift);page.locator("[data-departure]").click()
        page.locator("#leftTime").fill("11:30");page.locator("#departureReason").fill("Fictional departure")
        preview=page.locator("#departureImpact")
        if covered:expect(preview).to_contain_text("No new or worsened staffing shortfall")
        else:
            expect(preview).to_contain_text("12:00–14:00");expect(preview).to_contain_text("0 of 1")
        expect(preview).not_to_contain_text("No shift staffing target")
        commit(page);dayview(day)
        if covered:expect(page.locator(".issue-card")).to_have_count(0)
        else:
            expect(page.locator(".issue-card")).to_have_count(1)
            expect(page.locator(".issue-card")).to_contain_text("12:00–14:00")
            expect(line("MH002")).to_contain_text("07:30–12:00")
    print("PASS MHR-062 active RN target, exposed extension and covered control agree with saved Day view",flush=True)

    a=split("MH005",5)
    adjust(a);page.locator("#actualDay").select_option("6");page.locator("#actualSecondDay").select_option("1")
    page.locator("#adjustReason").fill("Both duties worked one day later");commit(page)
    decision("target",band="Night",day=6,counts={"Registered nurse":1})
    edit(a,7);page.locator("[data-sickness]").click();page.locator("#sickMode").select_option("part")
    expect(page.locator("#sickDate")).to_have_value("7")
    page.locator("#sickTime").fill("03:00");page.locator("#sickEnd").fill("04:00")
    expect(page.locator("#sickPreview")).to_contain_text("9 h worked · 1 h sick")
    page.locator("#sickDate").select_option("6")
    expect(page.locator("#sickPreview")).to_contain_text("10 h worked · 1 h sick")
    # A genuine absence on the original planned date can still be saved and cancelled.
    commit(page)
    booking=next(b for b in state()["ledger"]["bookings"] if b["person"]=="MH005")
    entry=lambda:next(r for r in state()["ledger"]["actuals"] if r["id"]==a["id"])
    assert entry()["absence"]["span"]==[6*1440+180,6*1440+240]
    decision("booking",id=booking["id"],rows=[])
    edit(a,7);page.locator("[data-sickness]").click();page.locator("#sickMode").select_option("part")
    page.locator("#sickTime").fill("03:00");page.locator("#sickEnd").fill("04:00");commit(page)
    saved=entry();assert saved["absence"]["span"]==[7*1440+180,7*1440+240] and saved["minutes"]==540
    issue(0);issue(1)
    for day,work in [(6,"20:30–23:30"),(7,"01:00–03:00 / 04:00–08:00")]:
        manager(day//7);expect(grid(page,"MH005",day)).to_contain_text(work)
        expect(staffcell("MH005",day)).to_contain_text(work)
        if day==7:
            expect(grid(page,"MH005",day)).to_contain_text("Sick leave")
            expect(staffcell("MH005",day)).to_contain_text("Unavailable")
            expect(staffcell("MH005",day)).not_to_contain_text("Sick")
        dayview(day);expect(line("MH005")).to_contain_text(work)
    gap=page.locator(".issue-card").filter(has_text="03:00–04:00");expect(gap).to_contain_text("0 of 1")
    rows,event=audit_csv(page,base,"booking",person="MH005",q=a["id"],first=iso(7),last=iso(7))
    assert event["id"]==rows[0]["id"] and any(lo<=7<=hi for lo,hi in event["spans"])
    pay("MH005",{1:10,4:9,9:1})
    print("PASS MHR-060 corrected Monday sickness, explicit original-date control, RN shortage, civil grids, stored interval, audit CSV and 10-hour handover",flush=True)

    b=split("MH020");issue(0);issue(1)
    edit(b);page.locator("[data-sickness]").click();commit(page)
    issue(0);issue(1)
    for day,work in [(6,"20:30–23:30"),(7,"01:00–08:00")]:
        manager(day//7);c=grid(page,"MH020",day);expect(c).to_contain_text("Sick leave");expect(c).to_contain_text(work)
        c=staffcell("MH020",day);expect(c).to_contain_text("Unavailable");expect(c).not_to_contain_text("Sick")
        dayview(day);expect(line("MH020")).to_contain_text("No confirmed interval")
    assert "already has a shift" in api("shift",dict(day=7,person="MH020",kind="Custom",parts=[[60,480]]),422)["error"].lower()
    pay("MH020",{1:10,4:0,9:10})

    c=split("MH022",parts=[[480,600],[720,840]])
    rule=dict(person="MH022",kinds=["Split"],days=list(range(7)),start=None,end=None,limit=None,maxShifts=None,notes="",firm=True,**{"from":6,"to":7})
    decision("agreement",**rule)
    adjust(c);page.locator("#actStart").fill("08:30");page.locator("#adjustReason").fill("Actual daytime start");commit(page)
    issue(0);issue(1);before=state()["ledger"]["publications"]
    adjust(c)
    for key,val in dict(actStart="20:30",actEnd="23:30",actStart2="01:00",actEnd2="08:00").items():page.locator("#"+key).fill(val)
    page.locator("#actualSecondDay").select_option("1");page.locator("#adjustReason").fill("Overnight duties worked");commit(page)
    for week in [0,1]:
        manager(week);act(page,"publish")
        for text in [names["MH022"],"20:30–23:30 / 01:00–08:00","Firm restriction","Night"]:
            expect(page.locator("#drawer")).to_contain_text(text)
        act(page,"commitDecision");expect(page.locator("#decisionError")).to_contain_text("Firm restriction")
    assert state()["ledger"]["publications"]==before
    decision("agreement",**dict(rule,id=state()["ledger"]["agreements"][0]["id"],firm=False))
    for week in [0,1]:
        issue(week)
        assert "Preference" in state()["ledger"]["publications"][-1]["warnings"][0]["text"]
    pay("MH022",{1:10,4:10})
    manager();payroll("MH005");act(page,"closePay");commit(page)
    for person,figures in [("MH005",{1:10,4:9,9:1}),("MH020",{1:10,4:0,9:10}),("MH022",{1:10,4:10}),("MH033",{1:10,4:10})]:
        pay(person,figures,True)
    decision("unlock",weeks=4,version=1,reason="Fictional cancellation check")
    edit(b,7);page.locator("#drawer [data-booking]").click();page.locator("[data-cancelbooking]").click();commit(page)
    issue(0);issue(1)
    for day,work in [(6,"20:30–23:30"),(7,"01:00–08:00")]:
        expect(staffcell("MH020",day)).to_contain_text(work);expect(staffcell("MH020",day)).not_to_contain_text("Unavailable")
        dayview(day);expect(line("MH020")).to_contain_text(work)
    pay("MH020",{1:10,4:10,9:0});pay("MH020",{1:10,4:0,9:10},True)
    print("PASS MHR-063/064 firm and advisory issues, private booked-off duties, restoration, all signed and printed payroll figures",flush=True)


def preview_corrected_sickness(page,view):
    from findings import commit
    def api(route,body=None):
        ok,result=page.evaluate("""async ([route,body])=>{
          const r=await MarySimulator.fetch('/api/'+route,body ? {body:JSON.stringify(body)} : {});
          return [r.ok,await r.json()];
        }""",[route,body])
        assert ok,result
        return result
    s=api("shift",dict(person="MH007",day=117,kind="Split",parts=[[1230,1410],[60,480]]))
    api("decision",dict(type="actual",rev=api("rota")["ledger"]["rev"],id=s["id"],category="Care worked",
                        actualDay=118,parts=s["parts"],secondDayOffset=1,minutes=600,reason="Fictional correction"))
    page.evaluate("MarySimulator.navigate('/manager?week=17')")
    view.locator(f'[data-edit="{s["id"]}"]').first.click();view.locator("[data-sickness]").click()
    view.locator("#sickMode").select_option("part");expect(view.locator("#sickDate")).to_have_value("119")
    view.locator("#sickTime").fill("03:00");view.locator("#sickEnd").fill("04:00")
    expect(view.locator("#sickPreview")).to_contain_text("9 h worked · 1 h sick");commit(view)
    page.reload()
    saved=next(a for a in api("rota")["ledger"]["actuals"] if a["id"]==s["id"])
    assert saved["minutes"]==540 and saved["absence"]["span"]==[119*1440+180,119*1440+240]
    print("PASS MHR-060 standalone phone form opened on Monday, dated preview and saved attendance after reload",flush=True)
