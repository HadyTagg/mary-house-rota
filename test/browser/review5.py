"""Manager, staff, audit CSV and rendered payroll acceptance for MHR-040–047."""
from tab_controls import tab_control
import json
from datetime import date, timedelta
from playwright.sync_api import expect
from findings import set_exceptional_hours
from review3 import audit_csv


def run(page,staff,base,manager,api,state,decision,allocation,payroll,report,publish,act,tab,commit):
    names={p["id"]:p["name"] for p in state()["people"]}
    def iso(day): return str(date(2026,11,30)+timedelta(days=day))
    def edit(s):
        manager(s["day"]//7)
        page.locator(f'[data-edit="{s["id"]}"]').first.click()
    def dayview(day):
        manager(day//7)
        page.locator(f'thead [data-day="{day}"]').click()
    def line(person): return page.locator(".dayline").filter(has_text=names[person])
    def staffcell(person,day):
        staff.goto(base+"/planner?week="+str(day//7))
        return staff.locator(".personrow").filter(has_text=names[person]).locator("td").nth(day%7)
    def adjust(s):
        manager();payroll(s["person"])
        page.locator(f'[data-actual="{s["id"]}"]').click()
    def actual(s,start,end,extra=60):
        decision("actual",id=s["id"],category="Care worked",start=start,end=end,minutes=(end-start)%1440,
            extraPaid=extra,extraReason="Independent allowance",reason="Fictional attendance")
    def figures(person,expected,version=None):
        manager();payroll(person)
        if version: tab_control(page, "handoverChoice").select_option(f"4/{version}")
        report(expected)
    def entry(s):return next(a for a in state()["ledger"]["actuals"] if a["id"]==s["id"])
    def training(title,day,people,**when):
        decision("session",title=title,day=day,people=people,**when)
        return next(s["id"] for s in state()["sessions"] if s["title"]==title)
    def training_panel(sid):
        manager();tab(page,"training")
        page.locator(f'[data-session="{sid}"]').first.click()
    decision("payrollWindow",start=0,length=4)
    decision("target",day=0,band="Early",counts={"Registered nurse":1})
    shift=allocation("MH001",0,450,480)
    actual(shift,600,720)
    allocation("MH002",0,450,600);allocation("MH003",0,720,870)
    original=state()
    for save in (False,True):
        edit(shift);page.locator("[data-withdraw]").click()
        for message in ["10:00–12:00","0 of 1","Care hours removed · 2 h","Exceptional hours removed · 1 h","Total hours removed · 3 h"]:
            expect(page.locator(".drawer-main")).to_contain_text(message)
        if not save:
            act(page,"close")
            assert state()==original
            figures("MH001",{1:3,4:2,11:1})
        else:
            page.locator("#withdrawReason").fill("Fictional cancellation");commit(page)
    dayview(0)
    expect(page.locator(".issue-card").filter(has_text="10:00–12:00")).to_contain_text("0 of 1")
    figures("MH001",{1:0,4:0,11:0})
    print("PASS MHR-040 cancel, effective RN gap, category amounts and reloaded withdrawal",flush=True)

    pid="MH010"
    split=api("shift",dict(person=pid,day=1,kind="Split",parts=[[450,630],[840,1020]]))
    adjust(split)
    for key,value in {"actStart":"08:00","actEnd":"10:30","actStart2":"14:00","actEnd2":"16:30"}.items():
        page.locator("#"+key).fill(value)
    expect(page.locator("#actualHours")).to_have_value("5")
    page.locator("#adjustReason").fill("Both intervals corrected");commit(page)
    figures(pid,{1:5,4:5,11:0})
    adjust(split);set_exceptional_hours(page, "0.5");page.locator("#extraReason").fill("Separate allowance")
    page.locator("#adjustReason").fill("Allowance approved");commit(page)
    stored=state()
    assert next(s for s in stored["shifts"] if s["id"]==split["id"])["parts"]==[[450,630],[840,1020]]
    assert entry(split)["intervals"]==[[1920,2070],[2280,2430]]
    rows,detail=audit_csv(page,base,"actual",person=pid,q=split["id"])
    assert any(json.loads(r["changes"]).get("intervals",{}).get("after")==entry(split)["intervals"] for r in rows)
    dayview(1)
    for interval in ["08:00–10:30","14:00–16:30"]:expect(line(pid)).to_contain_text(interval)

    recovered=allocation("MH011",2);actual(recovered,630,870)
    before=entry(recovered)
    adjust(recovered);page.locator("#category").select_option("Sick leave")
    page.locator("#adjustReason").fill("Sickness entry");commit(page)
    edit(recovered);page.locator("[data-wholesick]").click();page.locator("[data-clearlegacy]").click()
    expect(page.locator(".drawer-main")).to_contain_text("restores the attendance")
    page.locator("#clearReason").fill("Corrected sickness entry");commit(page)
    assert entry(recovered)==before
    figures("MH011",{1:5,4:4,11:1})

    sick=allocation("MH012",3);actual(sick,420,900)
    extended=entry(sick)
    edit(sick);page.locator("[data-wholesick]").click()
    for message in ["0 h worked","7 h sick","07:00–15:00","zero floor cover","1 h exceptional"]:
        expect(page.locator("#sickPreview")).to_contain_text(message)
    commit(page)
    assert entry(sick)["intervals"]==[]
    dayview(3);expect(line("MH012")).to_contain_text("No confirmed interval")
    figures("MH012",{1:8,4:0,9:7,11:1})

    for person,finish,second in [("MH013",884,862),("MH014",900,878)]:
        allocation(person,4,840,finish,"Custom")
        for start,end in [(840,862),(second,finish)]:
            sid=training(f"Workshop {start} {person}",4,[person],mode="timed",context="on",start=start,end=end)
            decision("attendance",session=sid,person=person,attendanceMode="full")
    dayview(4)
    expect(line("MH013")).to_contain_text("No confirmed interval")
    expect(line("MH014")).to_contain_text("14:22–14:38")
    figures("MH013",{1:0.5,4:0,5:0.5,10:0})
    figures("MH014",{1:0.75,4:0.25,5:0.5,10:0.25})

    manager();page.locator('[data-new="MH015,6"]').click();act(page,"quickDetails")
    page.locator("#kind").select_option("Split")
    for key,value in {"start0":"20:30","end0":"00:30","start1":"01:00","end1":"08:00"}.items():
        page.locator("#"+key).fill(value)
    act(page,"save");expect(page.locator("#drawer")).to_be_hidden()
    manager();act(page,"copyWeek");page.locator("#copyTo").fill(iso(56));commit(page)
    copied=next(s for s in state()["shifts"] if s["day"]==62 and s["person"]=="MH015")
    assert copied["parts"]==[[1230,30],[60,480]] and copied["credit"]==660
    dayview(7)
    for interval in ["00:00–00:30","01:00–08:00"]:expect(line("MH015")).to_contain_text(interval)
    figures("MH015",{1:11,4:11,10:11})

    group=["MH016","MH017"]
    sid=training("Group workshop",5,group,mode="direct",credit=60)
    for person in group:allocation(person,5)
    for person,mode in zip(group,["partial","absent"]):
        training_panel(sid)
        warning=page.locator("#drawer .impact").filter(has_text="Training timing unresolved")
        expect(warning).to_contain_text(names[person])
        if person==group[1]:expect(warning).not_to_contain_text(names[group[0]])
        page.locator(f'[data-attend="{sid},{person}"]').click()
        page.locator("#attMode").select_option(mode)
        if mode=="partial":
            page.locator("#attStart").fill("09:00");page.locator("#attEnd").fill("10:00")
        commit(page)
    training_panel(sid)
    expect(page.get_by_text("Training timing unresolved",exact=False)).to_have_count(0)
    manager();publish()
    expect(staffcell(pid,1)).to_contain_text("08:00–10:30 / 14:00–16:30")
    expect(staffcell("MH012",3)).to_contain_text("Unavailable")
    expect(staffcell("MH015",6)).to_contain_text("20:30–00:30 next day")
    expect(staffcell("MH015",6)).not_to_contain_text("01:00–08:00")
    manager(1);publish()
    expect(staffcell("MH015",7)).to_contain_text("01:00–08:00")
    manager();payroll(pid);act(page,"closePay");commit(page)
    for person,values in [
        (pid,{1:5.5,4:5,11:0.5}),("MH011",{1:5,4:4,11:1}),("MH012",{1:8,4:0,9:7,11:1}),
        ("MH013",{1:0.5,4:0,5:0.5,10:0}),("MH014",{1:0.75,4:0.25,5:0.5,10:0.25}),("MH015",{1:11,4:11,10:11})]:
        figures(person,values,1)
    training_panel(sid)
    expect(page.get_by_text("Training timing unresolved",exact=False)).to_have_count(0)
    frozen=state()
    assert "lock" in decision("attendance",422,session=sid,person=group[0],attendanceMode="absent")["error"].lower()
    assert "lock" in decision("session",422,id=sid,day=5,people=group,mode="direct",credit=60,title="Proposed amendment")["error"].lower()
    group_event=None
    for action,person in [("attendance",group[0]),("session",group[0]),("session",group[1])]:
        rows,event=audit_csv(page,base,action,person=person,first=iso(5),last=iso(5),q=sid)
        blocked=[r for r in rows if r["outcome"]=="blocked"]
        assert len(blocked)==1
        row=blocked[0]
        assert row["id"]==event["id"] and event["record"]==sid and event["scope"]["course"]=="Group workshop"
        assert event["spans"]==[[5,5]] and event["explanation"]=="Payroll locked"
        assert json.loads(row["people"])==([group[0]] if action=="attendance" else group)
        if action=="session":
            group_event=group_event or event["id"]
            assert event["id"]==group_event
    assert state()==frozen
    print("PASS MHR-041–047 issued staff, open/signed PDFs, split copy, per-attendee warnings and locked audit CSV",flush=True)

    decision("unlock",weeks=4,version=1,reason="Cancel sickness")
    edit(sick);page.locator("[data-booking]").click();page.locator("[data-cancelbooking]").click();commit(page)
    assert entry(sick)==extended
    figures("MH012",{1:9,4:8,9:0,11:1})
    edit(sick);page.locator("[data-wholesick]").click()
    page.locator("#sickMode").select_option("part")
    page.locator("#sickTime").fill("07:30");page.locator("#sickEnd").fill("14:30");commit(page)
    figures("MH012",{1:9,4:1,9:7,11:1})
    figures("MH012",{1:8,4:0,9:7,11:1},1)
    expect(staffcell("MH012",3)).to_contain_text("Unavailable")
    print("PASS MHR-043 cancellation restores extension and allowance; bounded sickness retains the two half-hours; signed v1 and staff issue preserved",flush=True)
