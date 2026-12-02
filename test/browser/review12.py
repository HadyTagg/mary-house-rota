"""Conflicting restored care and individual-date leave on a corrected duty."""
from tab_controls import tab_control
import json
from datetime import date,timedelta
from playwright.sync_api import expect
from review3 import audit_csv
from upgrade import prepare_source


def prepare(env,root):
    prepare_source(env,root,"1b8d73a85e0985e48eca0361782d6da2ac323fc7","""
import assert from "node:assert/strict";
import {database} from "./db.mjs";
import {annualPickup} from "./public/core.js";
const db=await database(), actor="fixture.manager";
const decide=async(type,fields)=>db.decision({type,...fields,rev:(await db.read()).ledger.rev},actor);
try {
  const plan={person:"MH040",day:28,kind:"Custom",parts:[[480,720]]};
  const a=await db.save(plan,actor);
  await decide("booking",{person:plan.person,category:"Annual leave",rows:[{day:28,shift:a.id,start:null,end:null}]});
  const pickup=await db.save({...plan,pickup:annualPickup(await db.read(),plan)},actor);
  const cancel={id:(await db.read()).ledger.bookings[0].id,rows:[]};
  await assert.rejects(decide("booking",cancel),/overlap/);
  await decide("actual",{id:pickup.id,category:"Sick leave",minutes:240,reason:"Fictional private note"});
  await decide("booking",cancel);
  const b=await db.save({person:"MH041",day:29,kind:"Night",parts:[[1230,480]]},actor);
  await decide("actual",{id:b.id,category:"Care worked",actualDay:30,start:660,end:900,minutes:240,reason:"Observed attendance"});
  await decide("booking",{person:"MH041",category:"Compassionate leave",rows:[{day:30,leave:240}]});
  const c=await db.save({...plan,person:"MH042"},actor);
  await decide("actual",{id:c.id,category:"Care worked",start:600,end:840,minutes:240,reason:"Observed attendance"});
  await assert.rejects(decide("booking",{person:"MH042",category:"Compassionate leave",rows:[{day:28,shift:c.id,start:720,end:840}]}),/planned shift/);
  await decide("close",{start:4,weeks:8});
  for(const [id,category] of [["MH040","Sick leave"],["MH041","Compassionate leave"]]) {
    const row=(await db.read()).ledger.closed.report.find(r=>r.id===id).total;
    assert.equal(row["Care worked"],240);assert.equal(row[category],240);
  }
} finally {await db.close();}
""")


def run(page,staff,base,manager,api,state,decision,allocation,payroll,report,publish,act,tab,commit):
    names={p["id"]:p["name"] for p in state()["people"]}
    def iso(day):return (date(2026,11,30)+timedelta(days=day)).isoformat()
    def adjust(s):
        manager();payroll(s["person"]);page.locator(f'[data-actual="{s["id"]}"]').click()
    def observed(s,start,end,day=None):
        adjust(s);page.locator("#actStart").fill(start);page.locator("#actEnd").fill(end)
        if day is not None:page.locator("#actualDay").select_option(str(day))
        page.locator("#adjustReason").fill("Observed duty");commit(page)
    def leave(pid,day,category):
        manager(day//7);tab(page,"leave");act(page,"teamLeave");page.locator("#chooseLeaveStaff").select_option(pid)
        page.locator("#leaveType").select_option(category);page.locator("#leaveDateMode").select_option("dates")
        page.locator("#leaveFrom").fill(iso(day));page.locator("#leaveTo").fill(iso(day))
    def handover(pid,values,version=None):
        manager();payroll(pid)
        if version:tab_control(page, "handoverChoice").select_option(version)
        report(values)
    def cancel(pid,blocked=None):
        manager();tab(page,"leave")
        row=page.locator(".listitem").filter(has_text=names[pid]);row.locator("[data-cancelbooking]").click()
        if blocked:
            act(page,"commitDecision")
            for text in blocked:expect(page.locator("#decisionError")).to_contain_text(text)
        else:commit(page)
    def dayview(pid,day):
        manager(day//7);page.locator(f'thead [data-day="{day}"]').click()
        return page.locator("#drawer .dayline").filter(has_text=names[pid])
    def issued(pid,day):
        staff.goto(base+"/planner?week="+str(day//7))
        return staff.locator(".personrow").filter(has_text=names[pid]).locator("td").nth(day%7)
    def audit(action,pid,day,reference,outcome):
        rows,event=audit_csv(page,base,action,person=pid,first=iso(day),last=iso(day),q=reference,outcome=outcome)
        assert event["actor"]["username"]=="rowan.ellis" and event["people"]==[pid]
        assert rows[0]["id"]==event["id"] and rows[0]["record"]==event["record"]
        return rows[0],event

    frozen=state()["ledger"]["closed"]
    handover("MH040",{1:8,4:4,9:4},"8/1")
    decision("unlock",weeks=8,version=1,reason="Verify reviewed records")
    manager(4);payroll("MH040");tab_control(page, "handoverChoice").select_option("unlocked/8")
    act(page,"closePay");act(page,"commitDecision")
    expect(page.locator("#decisionError")).to_contain_text("Sick leave")
    expect(page.locator("#decisionError")).to_contain_text("Overlapping work")
    previous=state()
    legacy=next(s for s in previous["shifts"] if s["person"]=="MH040" and
                not any(a["id"]==s["id"] for a in previous["ledger"]["actuals"]))
    audit("close","MH040",28,legacy["id"],"blocked")
    decision("withdraw",id=legacy["id"],reason="Resolve historical contradiction")
    manager(4);tab(page,"leave")
    page.locator(".listitem").filter(has_text=names["MH041"]).locator("[data-booking]").click()
    expect(page.locator("#leaveRows")).to_contain_text("Night");expect(page.locator("#ls0")).to_have_value("11:00");commit(page)
    decision("target",band="Daily",day=0,counts={"Registered nurse":1})
    decision("close",start=4,weeks=8,resignVersion=1)
    handover("MH040",{1:4,4:0,9:4},"8/2");handover("MH041",{1:4,4:0,7:4},"8/2")
    handover("MH041",{1:8,4:4,7:4},"8/1")
    assert frozen in state()["ledger"]["periods"]
    decision("payrollWindow",start=0,length=4)
    pid="MH001"
    original=allocation(pid,0,480,720,"Custom")
    leave(pid,0,"Annual leave");page.locator("#leaveChoice0").select_option("off");commit(page)
    manager();act(page,"add");page.locator("#quickPerson").select_option(pid);act(page,"quickDetails")
    page.locator("#kind").select_option("Custom");page.locator("#start0").fill("08:00");page.locator("#end0").fill("12:00")
    page.once("dialog",lambda d:d.accept());act(page,"save");expect(page.locator("#drawer")).to_be_hidden()
    pickup=next(s for s in state()["shifts"] if s["person"]==pid and s["id"]!=original["id"])
    cancel(pid,[original["id"],pickup["id"]])
    adjust(pickup);page.locator("#category").select_option("Sick leave")
    page.locator("#adjustReason").fill("Private pickup reason");commit(page)
    saved=state();cancel(pid,[original["id"],pickup["id"],"Sick leave"])
    assert state()==saved
    expect(dayview(pid,0).filter(has_text="No confirmed interval")).to_have_count(2)
    expect(page.locator(".issue-card").filter(has_text="Daily cover")).to_contain_text("0 of 1")
    manager();publish();expect(issued(pid,0)).to_contain_text("Unavailable");expect(issued(pid,0)).not_to_contain_text("Custom")
    annual={1:8,4:0,6:4,9:4};handover(pid,annual)
    row,event=audit("booking",pid,0,original["id"],"blocked")
    assert set(event["scope"]["shifts"])=={original["id"],pickup["id"]}
    assert event["explanation"]==row["explanation"]=="Overlapping duties" and "Private pickup reason" not in str(event)+str(row)
    print("PASS MHR-078 pickup, both blocked cancellations, zero RN cover, open PDF, reloaded bookings, staff issue and matched blocked audit CSV",flush=True)

    # The booked plans overlap, but the pickup actually moved past the original finish.
    disjoint="MH034";other=allocation(disjoint,0,480,720,"Custom")
    leave(disjoint,0,"Annual leave");page.locator("#leaveChoice0").select_option("off");commit(page)
    manager();act(page,"add");page.locator("#quickPerson").select_option(disjoint);act(page,"quickDetails")
    page.locator("#kind").select_option("Custom");page.locator("#start0").fill("08:00");page.locator("#end0").fill("12:00")
    page.once("dialog",lambda d:d.accept());act(page,"save");expect(page.locator("#drawer")).to_be_hidden()
    later=next(s for s in state()["shifts"] if s["person"]==disjoint and s["id"]!=other["id"])
    observed(later,"12:00","16:00");adjust(later);page.locator("#category").select_option("Sick leave")
    page.locator("#adjustReason").fill("Fictional absence");commit(page)
    cancel(disjoint);expect(dayview(disjoint,0).filter(has_text="08:00–12:00").first).to_contain_text("08:00–12:00")
    annual_pid=pid;pid="MH002"
    moved=allocation(pid,1,1230,480,"Night");observed(moved,"11:00","15:00",2)
    assert "already booked" in decision("booking",422,person=pid,category="Compassionate leave",rows=[dict(day=2,leave=240)])["error"]
    leave(pid,2,"Compassionate leave");expect(page.locator("#leaveRows")).to_contain_text("Night")
    expect(page.locator("#ls0")).to_have_value("11:00");expect(page.locator("#le0")).to_have_value("15:00")
    expect(page.locator("#lh0")).to_have_value("4");expect(page.locator("#leaveEffect0")).to_contain_text("none");commit(page)
    expect(dayview(pid,2)).to_contain_text("No confirmed interval");expect(page.locator(".issue-card").filter(has_text="Daily cover")).to_contain_text("0 of 1")
    same=allocation("MH030",0,480,720,"Custom");observed(same,"10:00","14:00")
    leave("MH030",0,"Compassionate leave");page.locator("#ls0").fill("12:00")
    expect(page.locator("#le0")).to_have_value("14:00");expect(page.locator("#lh0")).to_have_value("2")
    expect(page.locator("#leaveEffect0")).to_contain_text("10:00–12:00");commit(page)
    ctl=allocation("MH031",2,660,900,"Custom");leave(ctl["person"],2,"Compassionate leave");commit(page)
    leave("MH032",3,"Compassionate leave");expect(page.locator("#leaveRows")).to_contain_text("No linked shift");page.locator("#lh0").fill("3");commit(page)
    keep=allocation("MH033",1,1230,480,"Night");observed(keep,"11:00","15:00",2)
    leave(keep["person"],2,"Annual leave");page.locator("#leaveChoice0").select_option("work");commit(page)
    manager();tab(page,"leave");page.locator(".listitem").filter(has_text=names["MH033"]).locator("[data-booking]").click()
    expect(page.locator("#leaveChoice0")).to_have_value("work");expect(page.locator("#leaveRows")).to_contain_text("11:00–15:00")
    page.locator("#leaveChoice0").select_option("off");expect(page.locator("#lh0")).to_have_value("4");commit(page)
    manager();tab(page,"leave");page.locator(".listitem").filter(has_text=names["MH033"]).locator("[data-booking]").click()
    page.locator("#leaveChoice0").select_option("work");commit(page)
    manager();publish()
    for p in [pid,ctl["person"]]:
        entry=issued(p,2);expect(entry).to_contain_text("Unavailable");expect(entry).not_to_contain_text("Compassionate")
    expect(issued("MH030",0)).to_contain_text("10:00–12:00")
    row,event=audit("booking",pid,2,moved["id"],"completed")
    assert "Private pickup reason" not in str(event)+str(row)
    figures={disjoint:{1:8,4:4,6:0,9:4},annual_pid:annual,pid:{1:4,4:0,6:0,7:4,9:0},"MH030":{1:4,4:2,7:2},"MH031":{1:4,4:0,7:4},"MH032":{1:3,4:0,7:3},"MH033":{1:8,4:4,6:4}}
    for p,vals in figures.items():handover(p,vals)
    manager();payroll(pid);act(page,"closePay");commit(page)
    for p,vals in figures.items():handover(p,vals,"4/1")
    decision("unlock",weeks=4,version=1,reason="Check restored attendance")
    # Cancel each time-off decision and confirm its original attendance.
    manager();tab(page,"leave");page.locator(".listitem").filter(has_text=names[pid]).filter(has_text="Compassionate leave").locator("[data-cancelbooking]").click();commit(page)
    cancel("MH030");expect(dayview("MH030",0)).to_contain_text("10:00–14:00")
    expect(dayview(pid,2)).to_contain_text("11:00–15:00");manager();publish();expect(issued(pid,2)).to_contain_text("11:00–15:00")
    decision("withdraw",id=pickup["id"],reason="Resolve overlap");cancel(annual_pid)
    expect(dayview(annual_pid,0)).to_contain_text("08:00–12:00");handover(annual_pid,{1:4,4:4,7:0,9:0});handover(pid,{1:4,4:4,7:0})
    assert frozen in state()["ledger"]["periods"]
    print("PASS MHR-079 corrected Wednesday, planned control, Monday partial, standalone and annual-work controls; open and signed PDFs, audit, cancellation, republished care and conflict resolution",flush=True)
