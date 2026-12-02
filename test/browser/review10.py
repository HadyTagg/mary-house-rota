"""MHR-071–074 with independent manager and staff browsers and a disposable PostgreSQL database."""
from tab_controls import tab_control
import json
from playwright.sync_api import expect
from review3 import audit_csv
from upgrade import prepare_source

def prepare(env,root):
    prepare_source(env,root,"96de7c872daf1c914ea01f1a990e75e8055e75ae","""
import {database} from "./db.mjs";
const db=await database();
try {
  await db.save({person:"MH020",day:6,kind:"Split",parts:[[1230,60],[180,480]]},"fixture.manager");
  for(const week of [0,1]) await db.decision({type:"publish",week,reason:"Previous issue",rev:(await db.read()).ledger.rev},"fixture.manager");
} finally {await db.close();}
""")

def run(page,staff,base,manager,api,state,decision,allocation,payroll,report,publish,act,tab,commit):
    names={p["id"]:p["name"] for p in state()["people"]}
    def grid(view,pid,day):return view.locator(".personrow").filter(has_text=names[pid]).locator("td").nth(day%7)
    def issued(pid,day):
        staff.goto(base+"/planner?week="+str(day//7))
        return grid(staff,pid,day)
    def dayview(day):
        manager(day//7);page.locator(f'thead [data-day="{day}"]').click()
    def line(pid):return page.locator(".dayline").filter(has_text=names[pid])
    def issue(w):manager(w);publish()
    def adjust(s,w=0):
        manager(w);payroll(s["person"]);page.locator(f'[data-actual="{s["id"]}"]').click()
    def set_hours(s,start,end):
        adjust(s);page.locator("#actStart").fill(start);page.locator("#actEnd").fill(end)
        page.locator("#adjustReason").fill("Fictional observed hours");commit(page)
    old=state()["ledger"]["publications"]
    assert len(old)==2 and all(p["intervalsVersion"]==10 for p in old)
    expect(issued("MH020",6)).to_contain_text("20:30–01:00 / 03:00–08:00")
    expect(issued("MH020",7)).not_to_contain_text("03:00–08:00")
    api("shift",dict(person="MH021",day=6,kind="Split",parts=[[1230,1410],[180,480]]))
    decision("payrollWindow",start=0,length=4)
    rn="Registered nurse"
    decision("target",day=6,band="Daily",counts={rn:1})
    decision("target",day=6,band="Night",counts={rn:1})
    night=allocation("MH001",6,1230,480,"Night")
    def daily(day,count):
        dayview(day)
        if count:
            expect(page.locator("#drawer .impact").filter(has_text="Daily cover")).to_contain_text("1 of 1")
        else:expect(page.locator("#drawer .issue-card").filter(has_text="Daily cover")).to_contain_text("0 of 1")
    daily(6,1);daily(7,0)
    adjust(night);page.locator("#actStart").fill("01:00");page.locator("#actEnd").fill("08:00")
    page.locator("#actualDay").select_option("7")
    page.locator("#adjustReason").fill("Confirmed Monday duty");commit(page)
    daily(6,0);expect(line("MH001")).to_contain_text("No confirmed interval")
    daily(7,1);expect(line("MH001")).to_contain_text("01:00–08:00")
    expect(page.locator(".issue-card").filter(has_text="00:00–01:00")).to_contain_text("0 of 1")
    for w,day,count in [(0,6,0),(1,7,1)]:
        manager(w);tab(page,"checks")
        if count:expect(page.locator("#content .impact").filter(has_text="Mon 7 Dec").filter(has_text="Daily cover")).to_contain_text("1 of 1")
        else:expect(page.locator(".issue-card").filter(has_text="Sun 6 Dec").filter(has_text="Daily cover")).to_contain_text("0 of 1")
        issue(w)
        last=state()["ledger"]["publications"][-1]
        matches=[g for g in last["gaps"]+last["dailyMet"] if g["role"]==rn and g["day"]==day and g["band"]=="Daily"]
        assert [(g["have"],g["need"]) for g in matches]==[(count,1)]
        manager(w);act(page,"publish");version=page.locator("#drawer details").first
        version.locator("summary").click()
        expect(version.locator("p").filter(has_text=("Mon 7 Dec" if w else "Sun 6 Dec")+" Daily cover")).to_contain_text(str(count)+" of 1")
    for pid,sun in [("MH020","20:30–01:00 next day"),("MH021","20:30–23:30")]:
        for day,times in [(6,sun),(7,"03:00–08:00")]:
            manager(day//7);expect(grid(page,pid,day)).to_contain_text(times)
            sc=issued(pid,day);expect(sc).to_contain_text(times)
            if day==6:expect(sc).not_to_contain_text("03:00–08:00")
        dayview(7);expect(line(pid)).to_contain_text("03:00–08:00")
        if pid=="MH020":expect(line(pid)).to_contain_text("00:00–01:00")
    assert state()["ledger"]["publications"][:2]==old
    print("PASS MHR-071/072 corrected daily counts, regular Night, interval cover, old issues, Sunday overnight and Monday Split duties, both grids and issued counts",flush=True)

    recipient="MH003";care=allocation(recipient,0,480,720,"Custom")
    def handover(choice,ref,amount):
        # Every route opens a new page. Attribute both reads to that page's report.
        since=max((int(e["id"]) for e in api("audit",dict(person=recipient,export=True))["rows"]),default=0)
        manager();payroll(recipient)
        if choice!="open":tab_control(page, "handoverChoice").select_option(choice)
        report({1:amount,4:amount})
        for action in ["View payroll","View print payroll"]:
            rows,e=audit_csv(page,base,action,person=recipient,actor="rowan.ellis",first="2026-11-30",last="2026-12-27")
            assert int(e["id"])>since and e["record"]==ref and rows[0]["record"]==ref,(action,e)
            assert e["id"]==rows[0]["id"] and json.loads(rows[0]["people"])==e["people"]==[recipient]
            assert [e["first"],e["last"]]==[0,27] and e["actor"]["username"]=="rowan.ellis"
    handover("open","open",4)
    manager();payroll(recipient);act(page,"closePay");commit(page)
    frozen=state()["ledger"]["closed"]
    handover("open","4/1",4);handover("4/1","4/1",4)
    manager();payroll(recipient);act(page,"unlockPay");page.locator("#unlockReason").fill("Verify corrected attendance");commit(page)
    set_hours(care,"08:00","13:00");handover("open","unlocked/4",5);handover("unlocked/4","unlocked/4",5)
    manager();payroll(recipient);act(page,"closePay");commit(page)
    handover("open","4/2",5);handover("4/2","4/2",5);handover("4/1","4/1",4)
    assert next(p for p in state()["ledger"]["periods"] if p["version"]==1)==frozen
    for pid,hrs in [("MH001",7),("MH020",9.5),("MH021",8)]:
        manager();payroll(pid);tab_control(page, "handoverChoice").select_option("4/2");report({1:hrs,4:hrs})
        assert [float(r.locator("td").nth(4).inner_text()) for r in page.locator(".payScroll tbody tr").all()]==[hrs,0,0,0]
    print("PASS MHR-073 open, configured and explicit v1/v2, unlocked, original PDF, person, dates, manager and audit detail/CSV; MHR-071/072 signed originating-week totals",flush=True)

    decision("payrollWindow",start=5,length=4)
    parts=[[1230,1410],[60,480]];pid="MH033"
    split=api("shift",dict(person=pid,day=61,kind="Split",parts=parts))
    decision("actual",id=split["id"],category="Care worked",actualDay=62,parts=parts,minutes=600,reason="Fictional corrected attendance")
    decision("close",start=9,weeks=13)
    before=state();adjust(split,8);page.locator("[data-departure]").click()
    expect(page.locator("#departureDay")).to_have_value("63")
    expect(page.locator("#decisionError")).to_contain_text("1 Feb 2027")
    expect(page.locator('[data-action="commitDecision"]')).to_be_disabled()
    blocked=decision("departure",422,id=split["id"],absenceDay=63,finish=240,category="Sick leave",
                     worked=360,leave=240,reason="Private departure fixture")
    assert "01/02/2027" in blocked["error"]
    assert state()==before
    filters=dict(person=pid,q=split["id"],outcome="blocked")
    rows,e=audit_csv(page,base,"departure",first="2027-02-01",last="2027-02-01",**filters)
    assert len(rows)==1 and rows[0]["id"]==e["id"] and e["record"]==split["id"]
    assert e["actor"]["username"]=="rowan.ellis" and e["explanation"]==rows[0]["explanation"]=="Payroll locked"
    assert e["scope"]["proposed"]["spans"]==[[63,63]] and json.loads(rows[0]["spans"])==e["spans"]==[[61,63]]
    assert "Private departure fixture" not in str(rows)+str(e)
    assert not api("audit",dict(action="departure",first="2027-02-02",last="2027-02-02",**filters))["rows"]
    print("PASS MHR-074 locked Monday departure via Payroll form, unchanged saved rota and sign-off, matched February audit detail and CSV, Tuesday excluded",flush=True)
