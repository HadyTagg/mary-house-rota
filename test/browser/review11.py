"""Corrected whole absences on reviewed databases and through the current manager and staff screens."""
from tab_controls import tab_control
from playwright.sync_api import expect
from review3 import audit_csv
from upgrade import prepare_source


def prepare(env,root):
    prepare_source(env,root,"5c6f69e80b713bb10926f93c460a6530ddd56d5d","""
import {database} from "./db.mjs";
const db=await database();
async function decide(type,fields) {
  return db.decision({type,...fields,rev:(await db.read()).ledger.rev},"fixture.manager");
}
try {
  for (const [person,category] of [["MH021","Sick leave"],["MH022","Compassionate leave"],["MH023","planner"]]) {
    const shift=await db.save({person,day:6,kind:"Night",parts:[[1230,480]]},"fixture.manager");
    await decide("actual",{id:shift.id,category:"Care worked",start:660,end:900,actualDay:7,minutes:240,reason:"Corrected duty"});
    if (category==="planner") {
      await decide("booking",{person,category:"Sick leave",rows:[{day:6,shift:shift.id,start:null,end:null}]});
    } else {
      await decide("actual",{id:shift.id,category,minutes:690,reason:"Fixture reason"});
      const overlap=await db.save({person,day:7,kind:"Custom",parts:[[690,720]]},"fixture.manager");
      await decide("withdraw",{id:overlap.id,reason:"End baseline overlap test"});
    }
  }
  for (const week of [0,1]) await decide("publish",{week,reason:"Baseline issue"});
} finally {await db.close();}
""")


def run(page,staff,base,manager,api,state,decision,allocation,payroll,report,publish,act,tab,commit):
    names={p["id"]:p["name"] for p in state()["people"]}
    def cell(view,pid,day):
        return view.locator(".personrow").filter(has_text=names[pid]).locator("td").nth(day%7)
    def issued(pid,day):
        staff.goto(base+"/planner?week="+str(day//7))
        return cell(staff,pid,day)
    def edit(s,day):
        manager(day//7);cell(page,s["person"],day).locator(f'[data-edit="{s["id"]}"]').click()
    def adjust(s):
        manager(s["day"]//7);payroll(s["person"]);page.locator(f'[data-actual="{s["id"]}"]').click()
    def correct(s,start,end):
        adjust(s)
        page.locator("#actStart").fill(start);page.locator("#actEnd").fill(end)
        page.locator("#actualDay").select_option(str(s["day"]+1))
        page.locator("#adjustReason").fill("Fictional corrected attendance");commit(page)
    def book(s,category):
        if category=="planner":
            edit(s,s["day"]+1);page.locator("[data-wholesick]").click();commit(page)
        else:
            adjust(s);page.locator("#category").select_option(category)
            expect(page.locator("#actualHours")).to_have_value("11.5")
            page.locator("#adjustReason").fill("Private fixture reason");commit(page)
    def overlap(pid):
        result=api("shift",dict(person=pid,day=7,kind="Custom",parts=[[690,720]]),422)
        assert "already has a shift" in result["error"]
    def pay(pid,values,version=None):
        manager();payroll(pid)
        if version:tab_control(page, "handoverChoice").select_option(version)
        report(values)
        assert [float(r.locator("td").nth(1).inner_text()) for r in page.locator(".payScroll tbody tr").all()]==[values[1],0,0,0]
    def day_no_work(pid):
        manager(1);page.locator('thead [data-day="7"]').click()
        expect(page.locator(".dayline").filter(has_text=names[pid])).to_contain_text("No confirmed interval")
    old=state()["ledger"]["publications"]
    assert len(old)==2 and all(p["intervalsVersion"]==11 for p in old)
    expect(issued("MH023",6)).to_contain_text("Unavailable")
    expect(issued("MH023",7)).not_to_contain_text("Unavailable")
    for pid in ["MH021","MH022","MH023"]:overlap(pid)
    decision("payrollWindow",start=0,length=4)
    cases=[]
    for pid,cat in [("MH001","Sick leave"),("MH002","Compassionate leave"),("MH003","planner")]:
        s=allocation(pid,6,1230,480,"Night");correct(s,"11:00","15:00");book(s,cat);day_no_work(pid);overlap(pid)
        cases.append(s)
        manager(1);act(page,"add");page.locator("#quickPerson").select_option(pid);act(page,"quickDetails")
        page.locator("#kind").select_option("Custom")
        page.locator("#start0").fill("11:30");page.locator("#end0").fill("12:00");act(page,"save")
        expect(page.locator("#error")).to_contain_text("already has a shift")
    for week in [0,1]:manager(week);publish()
    for pid,cat in [("MH001","Sick leave"),("MH002","Compassionate leave"),("MH003","Sick leave"),("MH023","Sick leave")]:
        manager();expect(cell(page,pid,6)).not_to_contain_text(cat)
        manager(1);expect(cell(page,pid,7)).to_contain_text(cat);expect(cell(page,pid,7)).to_contain_text("11:00–15:00")
        expect(issued(pid,6)).not_to_contain_text("Unavailable")
        monday=issued(pid,7);expect(monday).to_contain_text("Unavailable");expect(monday).to_contain_text("11:00–15:00");expect(monday).not_to_contain_text(cat)
    manager();page.locator('thead [data-day="6"]').click()
    former=page.locator(".dayline").filter(has_text=names["MH003"])
    expect(former).to_contain_text("No confirmed interval");expect(former).not_to_contain_text("Sick leave")
    annual=allocation("MH004",0)
    decision("booking",person="MH004",category="Annual leave",rows=[dict(day=0,creditShift=annual["id"],start=None,end=None,leave=420,worked=0)])
    figures={"MH001":{1:11.5,4:0,9:11.5},"MH002":{1:11.5,4:0,7:11.5},"MH003":{1:11.5,4:0,9:11.5},"MH004":{1:14,4:7,6:7}}
    for pid,values in figures.items():pay(pid,values)
    manager();payroll("MH003");act(page,"closePay");commit(page)
    for pid,values in figures.items():pay(pid,values,"4/1")
    manager();payroll("MH003");act(page,"unlockPay");page.locator("#unlockReason").fill("Check restored attendance");commit(page)
    edit(cases[-1],7);page.locator("#drawer [data-booking]").click();page.locator("[data-cancelbooking]").click();commit(page)
    pay("MH003",{1:4,4:4,9:0});manager(1);publish();expect(issued("MH003",7)).to_contain_text("11:00–15:00")
    expect(cell(staff,"MH003",7)).not_to_contain_text("Unavailable")
    assert state()["ledger"]["publications"][:2]==old
    print("PASS MHR-076 A and MHR-077: reviewed database upgrade, allocation rejections, dated private issues, original publications, open and signed PDFs, annual alongside work and restored Monday",flush=True)

    decision("payrollWindow",start=5,length=4)
    boundary=[]
    for pid,category in [("MH011","Sick leave"),("MH012","planner")]:
        s=allocation(pid,61,1230,480,"Night");correct(s,"20:30","08:00");book(s,category);boundary.append(s)
    decision("payrollWindow",start=9,length=4)
    manager(9);payroll("MH011");act(page,"closePay");commit(page)
    frozen=state()
    for s in boundary:
        manager(8);page.locator('thead [data-day="61"]').click()
        page.locator('#drawer [data-edit="'+s["id"]+'"]').click()
        expect(page.locator("#drawer .pay-lock")).to_contain_text("1 Feb")
        expect(page.locator("#drawer [data-withdraw]")).to_have_count(0)
        edit(s,62);expect(page.locator("#drawer .pay-lock")).to_contain_text("1 Feb");expect(page.locator("#drawer [data-withdraw]")).to_have_count(0)
        result=decision("withdraw",422,id=s["id"],shiftRev=s["rev"],reason="Private withdrawal fixture")
        assert "locked" in result["error"].lower()
        filters=dict(person=s["person"],q=s["id"],outcome="blocked")
        rows,e=audit_csv(page,base,"withdraw",first="2027-02-01",last="2027-02-01",**filters)
        assert len(rows)==1 and rows[0]["id"]==e["id"] and e["record"]==s["id"]
        assert e["actor"]["username"]=="rowan.ellis" and rows[0]["explanation"]==e["explanation"]=="Payroll locked"
        assert "Private withdrawal fixture" not in str(rows)+str(e) and e["spans"]==[[61,63]]
        assert not api("audit",dict(action="withdraw",first="2027-02-02",last="2027-02-02",**filters))["rows"]
    assert state()==frozen
    manager(9);payroll("MH011");act(page,"unlockPay");page.locator("#unlockReason").fill("Authorised fictional correction");commit(page)
    for s in boundary:
        edit(s,62);page.locator("[data-withdraw]").click();page.locator("#withdrawReason").fill("Fictional authorised withdrawal");commit(page)
    after=state();assert not any(s["id"] in {r["id"] for r in after["shifts"]} for s in boundary)
    assert frozen["ledger"]["closed"] in after["ledger"]["periods"]
    print("PASS MHR-076 B: Payroll and planner locks before deletion, 1 February audit detail and CSV, unchanged shift, absence and signed report; authorised unlock permits withdrawal",flush=True)
