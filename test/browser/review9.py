"""MHR-066–070 through the manager and staff planners, payroll PDF and audit CSV."""
from findings import open_audit_filters, open_audit_record
from tab_controls import tab_control
from datetime import date,timedelta
import json
from playwright.sync_api import expect
from review3 import audit_csv

OVERNIGHT=[[1230,1410],[60,480]]

def prepare(env,root):
    from upgrade import prepare_source
    prepare_source(env,root,"36781201b2c74c8ff7a7c78bdc0d22215c02f15a","""
import {database} from './db.mjs';
const db=await database();
const decide=async (type,fields)=>db.decision({type,...fields,rev:(await db.read()).ledger.rev},"fixture.manager");
try {
  const person="MH032",parts=[[1230,1410],[60,480]];
  const s=await db.save({person,day:145,kind:"Split",parts},"fixture.manager");
  await decide("actual",{id:s.id,actualDay:146,category:"Care worked",minutes:600,parts,reason:"Recorded dates"});
  await decide("booking",{person,category:"Annual leave",week:20,weekMinutes:2100});
  await decide("publish",{week:21,reason:"Earlier staff issue"});
} finally {await db.close();}
""")


def run(page,staff,base,manager,api,state,decision,allocation,payroll,report,publish,act,tab,commit):
    names={p["id"]:p["name"] for p in state()["people"]}
    def iso(day):return str(date(2026,11,30)+timedelta(days=day))
    def grid(view,person,day):return view.locator(".personrow").filter(has_text=names[person]).locator("td").nth(day%7)
    def issued(person,day):
        staff.goto(base+"/planner?week="+str(day//7))
        return grid(staff,person,day)
    def dayview(day):
        manager(day//7);page.locator(f'thead [data-day="{day}"]').click()
    def line(person):return page.locator(".dayline").filter(has_text=names[person])
    def issue(week):manager(week);publish()
    def split(person,day,parts=OVERNIGHT):
        return api("shift",dict(person=person,day=day,kind="Split",parts=parts))
    def adjust(s):
        manager();payroll(s["person"]);page.locator(f'[data-actual="{s["id"]}"]').click()
    def edit(s,day):
        manager(day//7);grid(page,s["person"],day).locator(f'[data-edit="{s["id"]}"]').first.click()
    def rule(person,**kwargs):
        values=dict(person=person,kinds=["Custom"],days=list(range(7)),start=None,end=None,
                    limit=360,maxShifts=None,notes="",firm=True,**{"from":0,"to":13})
        decision("agreement",**dict(values,**kwargs))
    def pay(person,expected,signed=False):
        manager();payroll(person)
        if signed:tab_control(page, "handoverChoice").select_option("4/1")
        report(expected)
        assert [float(r.locator("td").nth(1).inner_text()) for r in page.locator(".payScroll tbody tr").all()]==[expected[1],0,0,0]
    def record(s):return next(r for r in state()["ledger"]["actuals"] if r["id"]==s["id"])
    previous=state()["ledger"]["publications"]
    assert len(previous)==1 and previous[0]["intervalsVersion"]==9
    manager(21);expect(grid(page,"MH032",147)).to_contain_text("01:00–08:00")
    expect(issued("MH032",147)).not_to_contain_text("Unavailable")
    issue(21);expect(issued("MH032",147)).to_contain_text("01:00–08:00")
    expect(grid(staff,"MH032",147)).to_contain_text("Unavailable")
    assert state()["ledger"]["publications"][0]==previous[0]
    decision("payrollWindow",start=0,length=4)

    role="Activity coordinator";coord=next(p["id"] for p in state()["people"] if p["role"]==role)
    rule(coord,start=600,end=840,limit=None)
    decision("target",day=0,band="Daily",counts={role:1})
    dayview(0);gap=page.locator(".issue-card").filter(has_text="Daily")
    expect(gap).to_contain_text("0 of 1");gap.locator("[data-gap]").first.click()
    page.locator("#who").select_option(coord);page.locator("#start0").fill("10:00");page.locator("#end0").fill("14:00")
    act(page,"save");expect(page.locator("#drawer")).to_be_hidden()
    dayview(0);expect(page.locator("#drawer")).to_contain_text("1 of 1");expect(line(coord)).to_contain_text("10:00–14:00")
    decision("target",day=1,band="Early",counts={role:1});dayview(1)
    page.locator(".issue-card").filter(has_text="Early").first.locator("[data-gap]").first.click()
    expect(page.locator("#drawer")).to_contain_text("full interval")
    print("PASS MHR-068 daily coordinator 10:00–14:00, 1 of 1 after reload, full Early requirement retained",flush=True)

    a=split("MH001",5);adjust(a);page.locator("#actualDay").select_option("6")
    page.locator("#actualSecondDay").select_option("1");page.locator("#adjustReason").fill("Shift worked on corrected dates");commit(page)
    adjust(a);page.locator("[data-departure]").click();expect(page.locator("#departureDay")).to_have_value("7")
    page.locator("#leftTime").fill("04:00")
    expect(page.locator("#departureImpact")).to_contain_text("6 h worked")
    page.locator("#departureReason").fill("Private test departure");commit(page)
    b=split("MH002",0,[[480,600],[720,960]]);adjust(b)
    page.locator("#actEnd").fill("12:00");page.locator("#actStart2").fill("14:00")
    page.locator("#adjustReason").fill("Split break moved");commit(page)
    edit(b,0);page.locator("[data-sickness]").click();page.locator("#sickMode").select_option("part")
    page.locator("#sickTime").fill("09:30");page.locator("#sickEnd").fill("11:30")
    expect(page.locator("#sickPreview")).to_contain_text("4 h worked · 0.5 h sick")
    page.locator("#sickDate").select_option("0");expect(page.locator("#sickPreview")).to_contain_text("4 h worked · 2 h sick")
    commit(page);issue(0);issue(1)
    for s,day,work,away in [(a,6,["20:30–23:30"],None),(a,7,["01:00–04:00"],"04:00–08:00"),
                            (b,0,["08:00–09:30","11:30–12:00","14:00–16:00"],"09:30–11:30")]:
        manager(day//7);cell=grid(page,s["person"],day)
        for times in work:expect(cell).to_contain_text(times)
        if away:expect(cell).to_contain_text(away)
        sc=issued(s["person"],day)
        for times in work:expect(sc).to_contain_text(times)
        if s==a and away:expect(sc).to_contain_text("Unavailable");expect(sc).to_contain_text(away)
        expect(sc).not_to_contain_text("Sick")
        dayview(day)
        for times in work:expect(line(s["person"])).to_contain_text(times)
    for s,day,lo,hi,care,sick,action in [(a,7,240,480,360,240,"departure"),(b,0,570,690,240,120,"booking")]:
        r=record(s);assert r["absence"]["duties"]==[[day*1440+lo,day*1440+hi]]
        assert [r["minutes"],r["absence"]["minutes"]]==[care,sick]
        rows,event=audit_csv(page,base,action,person=s["person"],first=iso(day),last=iso(day),q=s["id"])
        assert event["outcome"]=="completed" and "Private test departure" not in str(rows)
        pay(s["person"],{1:(care+sick)/60,4:care/60,9:sick/60})
    print("PASS MHR-066 corrected departure and bounded sickness, civil grids, attendance, dated audit/CSV and open printed handovers",flush=True)

    first=allocation("MH010",0,480,720,"Custom")
    second=allocation("MH011",0,480,960,"Custom")
    third=allocation("MH012",0,480,720,"Custom")
    allocation("MH012",1,480,720,"Custom")
    edit(third,0);page.locator("[data-sickness]").click();commit(page)
    for s,end in [(second,"12:00"),(first,"16:00")]:
        adjust(s);page.locator("#actStart").fill("08:00");page.locator("#actEnd").fill(end);page.locator("#adjustReason").fill("Observed finish");commit(page)
    rule("MH011");rule("MH012",maxShifts=1);issue(0)
    expect(issued("MH011",0)).to_contain_text("08:00–12:00")
    expect(issued("MH012",0)).to_contain_text("Unavailable");expect(issued("MH012",1)).to_contain_text("08:00–12:00")
    pay("MH012",{1:8,4:4,9:4});frozen=state()["ledger"]["publications"]
    rule("MH010");manager();act(page,"publish");expect(page.locator("#drawer")).to_contain_text("weekly limit is 6 hours")
    act(page,"commitDecision");expect(page.locator("#decisionError")).to_contain_text("Firm restriction")
    assert state()["ledger"]["publications"]==frozen and record(first)["minutes"]==480
    aid=next(g["id"] for g in state()["ledger"]["agreements"] if g["person"]=="MH010")
    rule("MH010",id=aid,firm=False);manager();act(page,"publish");expect(page.locator("#drawer")).to_contain_text("Preference")
    page.locator("#pubReason").fill("Test issue");commit(page);expect(issued("MH010",0)).to_contain_text("08:00–16:00")
    rule("MH010",id=aid);adjust(first);page.locator("#actEnd").fill("14:00")
    page.locator("#adjustReason").fill("Six hours observed");commit(page);issue(0)
    expect(issued("MH010",0)).to_contain_text("08:00–14:00")
    print("PASS MHR-067 firm 8/4/6-hour cases, advisory publication, one working shift plus one absent, unchanged blocked issue",flush=True)

    leaves=[]
    for pid,category,keep in [("MH020","Annual leave",False),("MH021","Compassionate leave",False),
                              ("MH022","Maternity leave",False),("MH023","Annual leave",True)]:
        leaves.append((split(pid,6),category,keep))
    issue(0);issue(1)
    for s,category,keep in leaves:
        pid=s["person"];expect(issued(pid,7)).to_contain_text("01:00–08:00")
        manager();tab(page,"leave");act(page,"teamLeave");page.locator("#chooseLeaveStaff").select_option(pid)
        page.locator("#leaveType").select_option(category);page.locator("#weekHours").fill("35")
        if keep:page.locator("#keepWeekShifts").check()
        commit(page)
    issue(0);issue(1)
    figures={"MH001":{1:10,4:6,9:4},"MH002":{1:6,4:4,9:2},"MH012":{1:8,4:4,9:4}}
    for s,category,keep in leaves:
        pid=s["person"];col={"Annual leave":6,"Compassionate leave":7,"Maternity leave":8}[category]
        figures[pid]={1:45 if keep else 35,4:10 if keep else 0,col:35}
        for day,time in [(6,"20:30–23:30"),(7,"01:00–08:00")]:
            manager(day//7);cell=grid(page,pid,day);expect(cell).to_contain_text(time)
            sc=issued(pid,day);expect(sc).to_contain_text(time);expect(sc).not_to_contain_text(category)
            if not keep:expect(cell).to_contain_text(category);expect(sc).to_contain_text("Unavailable")
            else:expect(sc).not_to_contain_text("Unavailable")
            dayview(day);expect(line(pid)).to_contain_text(time if keep else "No confirmed interval")
        pay(pid,figures[pid])
    manager();payroll("MH001");act(page,"closePay");commit(page)
    for pid,expected in figures.items():pay(pid,expected,True)
    check=record(a)
    assert "locked" in decision("departure",422,id=a["id"],finish=240,absenceDay=7,worked=360,leave=240,
                                category="Sick leave",reason="Fictional lock replay")["error"].lower()
    assert record(a)==check
    decision("unlock",weeks=4,version=1,reason="Test restoration")
    for s,category,keep in leaves:
        if keep:continue
        edit(s,7);page.locator("#drawer [data-booking]").click();page.locator("[data-cancelbooking]").click();commit(page)
    issue(0);issue(1)
    for s,category,keep in leaves:
        for day,time in [(6,"20:30–23:30"),(7,"01:00–08:00")]:
            expect(issued(s["person"],day)).to_contain_text(time);expect(grid(staff,s["person"],day)).not_to_contain_text("Unavailable")
    print("PASS MHR-066/067/069 signed PDFs, payroll lock, three whole-week categories, keep-shifts control and both restored duties",flush=True)

    run_lock_case(decision,api,state,split,page,base,edit,commit)

def run_lock_case(decision,api,state,split,page,base,edit,commit):
    s=split("MH033",61)
    decision("actual",id=s["id"],category="Care worked",actualDay=62,parts=OVERNIGHT,minutes=600,reason="Corrected attendance")
    edit(s,63);page.locator("[data-sickness]").click();commit(page)
    booking=next(b for b in state()["ledger"]["bookings"] if b["person"]=="MH033")
    decision("close",start=9,weeks=13)
    edit(s,63);expect(page.locator("#drawer")).to_contain_text("locked")
    before=state();error=decision("booking",422,id=booking["id"],rows=[],reason="Private fixture reason")
    assert "lock" in error["error"].lower() and state()==before
    filters=dict(q=s["id"],person="MH033",outcome="blocked")
    rows,event=audit_csv(page,base,"booking",first="2027-02-01",last="2027-02-01",**filters)
    assert len(rows)==1 and rows[0]["id"]==event["id"] and json.loads(rows[0]["spans"])==[[61,63]]
    assert event["record"]==s["id"] and event["actor"]["username"]=="rowan.ellis" and event["explanation"]=="Payroll locked"
    assert "Private fixture reason" not in str(rows)+str(event)
    assert not api("audit",dict(action="booking",first="2027-02-02",last="2027-02-02",**filters))["rows"]
    print("PASS MHR-070 locked cancellation unchanged, 1 February audit detail/CSV ID, manager and reason, 2 February excluded",flush=True)

def preview_lock(page,view):
    import csv
    def api(route,body=None,expected=200):
        status,result=page.evaluate("""async ([route,body])=>{
          const r=await MarySimulator.fetch('/api/'+route,body ? {body:JSON.stringify(body)} : {});
          return [r.status,await r.json()];
        }""",[route,body])
        assert status==expected,result
        return result
    def decision(kind,expected=200,**fields):
        return api("decision",dict(type=kind,rev=api("rota")["ledger"]["rev"],**fields),expected)
    pid="MH033"
    s=api("shift",dict(kind="Split",person=pid,day=61,parts=OVERNIGHT))
    decision("actual",id=s["id"],category="Care worked",actualDay=62,parts=OVERNIGHT,minutes=600,reason="Fictional correction")
    decision("booking",person=pid,category="Sick leave",rows=[dict(day=61,shift=s["id"],start=None,end=None)])
    booking=next(b for b in api("rota")["ledger"]["bookings"] if b["person"]==pid)
    dep=api("shift",dict(kind="Split",person="MH034",day=61,parts=OVERNIGHT))
    decision("actual",id=dep["id"],category="Care worked",actualDay=62,parts=OVERNIGHT,minutes=600,reason="Corrected duty dates")
    decision("close",start=9,weeks=13)
    before=api("rota")
    assert "locked" in decision("booking",422,id=booking["id"],rows=[],reason="Private test reason")["error"].lower()
    assert "locked" in decision("departure",422,id=dep["id"],absenceDay=63,finish=240,category="Sick leave",
                                worked=360,leave=240,reason="Private test reason")["error"].lower()
    page.reload()
    assert api("rota")==before
    def verify(action,person,shift):
        page.evaluate("MarySimulator.navigate('/audit')")
        open_audit_filters(view)
        filters=dict(action=action,outcome="blocked",person=person,q=shift["id"])
        for k,v in dict(filters,first="2027-02-01",last="2027-02-01").items():
            field=view.locator('[name="'+k+'"]')
            if k=="outcome":field.select_option(v)
            else:field.fill(v)
        view.locator("#auditFilters button").click()
        row=view.locator(".audit-row");expect(row).to_have_count(1);open_audit_record(row)
        detail=row.locator("pre");expect(detail).to_contain_text('"id"')
        event=json.loads(detail.inner_text())
        with page.expect_download() as download:view.locator("#auditExport").click()
        with open(download.value.path(),encoding="utf-8-sig") as f:rows=list(csv.DictReader(f))
        assert len(rows)==1 and event["id"]==rows[0]["id"] and event["record"]==shift["id"]
        assert event["actor"]["username"]=="rowan.ellis" and event["people"]==[person]
        assert json.loads(rows[0]["spans"])==event["spans"]==[[61,63]]
        assert event["explanation"]==rows[0]["explanation"]=="Payroll locked" and "Private test reason" not in str(rows)+str(event)
        assert not api("audit",dict(filters,first="2027-02-02",last="2027-02-02"))["rows"]
        return event["id"]
    original=verify("booking",pid,s)
    verify("departure","MH034",dep)
    page.evaluate("""()=>{
      const original=MarySimulator.fetch.bind(MarySimulator);
      window.delayedAuditDetails=0;
      MarySimulator.fetch=async (url,init)=>{
        if (url==="/api/audit" && JSON.parse(init.body).id) {
          ++window.delayedAuditDetails;
          await new Promise(resolve=>setTimeout(resolve,200));
        }
        return original(url,init);
      };
    }""")
    assert verify("booking",pid,s)==original
    assert page.evaluate("window.delayedAuditDetails")==1
    print("PASS MHR-070/074/075 standalone phone: both corrected-date rejections, identical booking ID in normal and delayed audit detail and CSV",flush=True)
