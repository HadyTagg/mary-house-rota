"""Staffing drafts, annual leave, protected training capacity and factual duties on fictional PostgreSQL and phone accounts."""
from tab_controls import tab_control
import sys
from pathlib import Path
from playwright.sync_api import expect, sync_playwright
from findings import act, commit, disposable_server, launch_browser, tab
from handover_pdf import assert_pdf_week, prepare_print, printed
from review13 import iso, with_accounts
from review15 import audit_events


def workflows(page,v,second,other,reader,staff,navigate,request,decision):
    def state():
        return request(page,"rota")

    names={p["id"]:p["name"] for p in state()["people"]}
    rn="MH001"
    def manager(w=0):
        navigate(page,"/manager?week="+str(w))
        expect(v.locator(".personrow").first).to_be_visible()

    def allocate(pid,day,parts,kind="Custom",**fields):
        return request(page,"shift",dict(person=pid,day=day,kind=kind,parts=parts,**fields))

    def issue(w=0):
        manager(w)
        act(v,"publish")
        v.locator("#pubReason").fill("Fictional publication")
        commit(v)
        return state()["ledger"]["publications"][-1]

    def cell(pid,day):
        navigate(reader,"/planner?week="+str(day//7))
        return staff.locator(".personrow").filter(has_text=names[pid]).locator("td").nth(day%7)

    def day_view(day):
        manager(day//7)
        v.locator(f'thead [data-day="{day}"]').click()

    def pay(pid=rn):
        manager()
        tab(v,"payroll")
        v.locator("#payPerson").select_option(pid)

    def pdf(pid,rows,version=None):
        pay(pid)
        if version:
            tab_control(v, "handoverChoice").select_option(version)
        prepare_print(v)
        act(v,"printPay")
        text=printed(page,v)
        for index,expected in rows.items():
            assert_pdf_week(text,index,expected)

    def sign():
        pay()
        act(v,"closePay")
        commit(v)

    def unlock():
        pay()
        act(v,"unlockPay")
        v.locator("#unlockReason").fill("Fictional attendance correction")
        commit(v)

    def adjust(s):
        pay(s["person"])
        v.locator(f'[data-actual="{s["id"]}"]').click()

    def training(sid,week=0):
        manager(week)
        tab(v,"training")
        v.locator(f'[data-session="{sid}"]').first.click()

    def attendance(sid,pid,mode,interval=None,week=0):
        training(sid,week)
        v.locator(f'[data-attend="{sid},{pid}"]').click()
        v.locator("#attMode").select_option(mode)
        if interval:
            v.locator("#attStart").fill(interval[0])
            v.locator("#attEnd").fill(interval[1])

    def audit(action,pid=None,outcome="completed",record=None,**dates):
        return audit_events(page,v,navigate,request,action,pid,outcome,"rowan.ellis",record,**dates)

    def settings(action):
        navigate(page,"/settings?week=0")
        act(v,action)

    decision("payrollWindow",start=0,length=4)
    case=sys.argv[2]
    if case=="bands":
        settings("rules")
        nurse=v.get_by_role("spinbutton",name="Registered Nurse",exact=True)
        female=v.locator("#femaleMinimum")
        counts=v.locator('[name="femaleRoles"][value="Registered nurse"]')
        nurse.fill("1");female.fill("1");counts.check()
        band=v.locator("#targetBand");band.select_option("Late")
        expect(nurse).to_have_value("0");expect(counts).not_to_be_checked()
        nurse.fill("2")
        band.select_option("Early")
        v.locator("#targetDay").fill(iso(7))
        expect(nurse).to_have_value("1");expect(female).to_have_value("1");expect(counts).to_be_checked()
        save=v.locator('[data-action="commitDecision"]').element_handle()
        save.click();save.wait_for_element_state("hidden");expect(v.get_by_text("Shift Staffing Targets saved",exact=True)).to_be_visible()
        band.select_option("Late");expect(nurse).to_have_value("2");expect(v.locator("#targetDay")).to_have_value(iso(0))
        save=v.locator('[data-action="commitDecision"]').element_handle()
        save.click();save.wait_for_element_state("hidden");expect(v.get_by_text("Shift Staffing Targets saved",exact=True)).to_be_visible()
        settings("rules");v.locator("#targetDay").fill(iso(7));expect(nurse).to_have_value("1")
        day_view(7)
        for where in ["#drawer","#content"]:
            if where=="#content":manager(1);tab(v,"checks")
            for label in ["Female staff needed","Registered Nurse needed"]:
                card=v.locator(where+" .issue-card").filter(has_text=label).filter(has_text="07:30–14:30").first
                expect(card).to_contain_text("0 of 1")
        gaps=[g for g in issue(1)["gaps"] if g["day"]==7]
        assert sum((g["band"],g["have"],g["need"],g["start"],g["end"])==("Early",0,1,450,870) for g in gaps)==2
        assert any(g["band"]=="Late" and g["need"]==2 for g in gaps)
        audit("target",first=iso(7),last=iso(7))
    elif case=="weeks":
        decision("target",day=7,band="Early",counts={"Registered nurse":2})
        for pid,week_first in [(rn,False),("MH002",True)]:
            for day in (0,7):allocate(pid,day,[[450,870]],"Early")
            manager();tab(v,"leave");act(v,"teamLeave");v.locator("#chooseLeaveStaff").select_option(pid)
            if week_first:v.locator("#leaveWeekStart").fill(iso(7))
            v.locator("#weekHours").fill("17.5");v.locator("#keepWeekShifts").check()
            if not week_first:v.locator("#leaveWeekStart").fill(iso(7))
            expect(v.locator("#weekHours")).to_have_value("17.5");expect(v.locator("#keepWeekShifts")).to_be_checked()
            commit(v)
        decision("contract",person="MH003",week=1,pattern=[1800],once=False)
        manager();tab(v,"leave");act(v,"teamLeave");v.locator("#chooseLeaveStaff").select_option("MH003")
        v.locator("#leaveWeekStart").fill(iso(7));expect(v.locator("#weekHours")).to_have_value("30")
        pub=issue(1)
        assert not any(g["day"]==7 and g["band"]=="Early" for g in pub["gaps"])
        for pid in [rn,"MH002"]:
            day_view(7);expect(v.locator(".dayline").filter(has_text=names[pid])).to_contain_text("07:30–14:30")
            pdf(pid,{1:{1:24.5,4:7,6:17.5}})
            audit("booking",pid,first=iso(7),last=iso(7))
        sign()
        for pid in [rn,"MH002"]:
            expect(cell(pid,7)).to_contain_text("07:30–14:30")
            pdf(pid,{1:{1:24.5,4:7,6:17.5}},"4/1")
        unlock()
        bid=next(b["id"] for b in state()["ledger"]["bookings"] if b["person"]==rn)
        manager(1);tab(v,"leave");v.locator(f'[data-booking="{bid}"]').click()
        expect(v.locator("#keepWeekShifts")).to_be_checked()
        v.locator("#weekHours").fill("18");commit(v);pdf(rn,{1:{1:25,4:7,6:18}})
        manager(1);tab(v,"leave");v.locator(f'[data-cancelbooking="{bid}"]').click();commit(v)
        pdf(rn,{1:{1:7,4:7,6:0}})
        audit("booking",rn)
    elif case=="capacity":
        allocate(rn,27,[[1380,960]])
        sid=decision("session",day=28,title="Separate skills course",mode="direct",credit=420,context="separate",people=[rn])["session"]
        attendance(sid,rn,"full",week=4);commit(v)
        sign();original=state()["ledger"]["closed"]
        manager(4);act(v,"add");v.locator("#quickPerson").select_option(rn)
        v.locator("#quickDay").fill(iso(28));act(v,"quickDetails");v.locator("#kind").select_option("Custom")
        v.locator("#start0").fill("16:00");v.locator("#end0").fill("18:00");act(v,"save")
        expect(v.locator("#error")).to_contain_text("420 minutes attended, 360 minutes available")
        assert len(state()["shifts"])==1
        v.locator("#end0").fill("17:00");act(v,"save");expect(v.locator("#drawer")).to_be_hidden()
        blocked=[audit("Add shift",rn,"blocked",first=iso(d),last=iso(d)) for d in (27,28)]
        assert blocked[0][0]["id"]==blocked[1][0]["id"]
        issue(4);expect(cell(rn,28)).to_contain_text("16:00–17:00")
        pdf(rn,{3:{4:17}},"4/1")
        decision("payrollWindow",start=4,length=4);pdf(rn,{0:{4:1,5:7}});sign()
        pdf(rn,{0:{4:1,5:7}},"8/1");assert original in state()["ledger"]["periods"]
    elif case=="restoration":
        # Three people demonstrate independent ways of adding care on the open Monday.
        for person in [rn,"MH002","MH003"]:
            allocate(person,27,[[1380,960]])
        edit=allocate(rn,28,[[960,1020]])
        restore=allocate("MH002",28,[[960,1080]])
        decision("booking",person="MH002",category="Annual leave",rows=[dict(day=28,shift=restore["id"],start=None,end=None)])
        leave=state()["ledger"]["bookings"][-1]
        allocate("MH014",35,[[480,540]])
        allocate("MH003",35,[[960,1080]])
        sid=decision("session",title="Separate skills course",mode="direct",context="separate",day=28,credit=420,people=[rn,"MH002","MH003"])["session"]
        for person in [rn,"MH002","MH003"]:
            decision("attendance",session=sid,person=person,attendanceMode="full")
        sign()
        initial=state()
        manager(4);v.locator(f'[data-edit="{edit["id"]}"]').first.click()
        v.locator("#end0").fill("18:00");act(v,"save")
        expect(v.locator("#error")).to_contain_text("360 minutes available")
        manager(5);act(v,"copyWeek");v.locator("#copyTo").fill(iso(28));act(v,"commitDecision")
        expect(v.locator("#decisionError")).to_contain_text("360 minutes available")
        manager(4);tab(v,"leave");v.locator(f'[data-cancelbooking="{leave["id"]}"]').click();act(v,"commitDecision")
        expect(v.locator("#decisionError")).to_contain_text("360 minutes available")
        after=state()
        assert after["shifts"]==initial["shifts"] and after["ledger"]["bookings"]==initial["ledger"]["bookings"]
        assert after["ledger"]["closed"]==initial["ledger"]["closed"]
        issue(4);expect(cell(rn,28)).to_contain_text("16:00–17:00");expect(cell("MH002",28)).to_contain_text("Unavailable")
        for action,person in [("Edit shift",rn),("copyWeek","MH003"),("booking","MH002")]:
            ids=[audit(action,person,"blocked",first=iso(day),last=iso(day))[0]["id"] for day in [27,28]]
            assert ids[0]==ids[1]
    elif case=="premium":
        parts=[[1200,1320],[60,180]]
        s=allocate(rn,6,parts,"Split",secondDayOffset=1)
        allocate("MH002",7,parts,"Split",secondDayOffset=1)
        allocate("MH003",6,parts,"Split",secondDayOffset=1)
        old=issue()
        adjust(s);v.locator("#actualDay").select_option("7");v.locator("#actualSecondDay").select_option("1")
        v.locator("#adjustReason").fill("Confirmed later working dates");commit(v)
        issue(1)
        for pid in [rn,"MH002"]:
            for day,times in [(7,"20:00–22:00"),(8,"01:00–03:00")]:
                expect(cell(pid,day)).to_contain_text(times)
                day_view(day);expect(v.locator(".dayline").filter(has_text=names[pid])).to_contain_text(times)
        for version in [None,"4/1","4/2"]:
            if version=="4/1":sign()
            if version=="4/2":unlock();sign()
            for pid,w,premium in [(rn,0,0),("MH002",1,0),("MH003",0,4)]:
                pdf(pid,{w:{1:4,4:4,10:premium}},version)
        assert old in state()["ledger"]["publications"]
        audit("actual",rn,record=s["id"]);audit("Add shift","MH002",first=iso(7),last=iso(7))
    elif case=="minutes":
        decision("target",day=0,band="Early",counts={"Registered nurse":1})
        fixtures=[]
        for day,(route,end,leave) in enumerate([("pay",870,455),("planner",870,455),("pay",455,453),("planner",455,453),("whole",455,450)]):
            pid=f"MH00{day+1}"
            s=allocate(pid,day,[[450,end]],"Early" if end==870 else "Custom")
            when="07:35" if leave==455 else "07:33"
            if route=="pay":
                adjust(s);v.locator("[data-departure]").click();v.locator("#leftTime").fill(when)
                v.locator("#departureReason").fill("Fictional early departure")
            else:
                manager();v.locator(f'[data-edit="{s["id"]}"]').first.click()
                v.locator("[data-sickness]").click()
                if route != "whole":
                    v.locator("#sickMode").select_option("left")
                    v.locator("#sickTime").fill(when)
            commit(v);fixtures.append((s,route,leave))
        pub=issue()
        for s,route,leave in fixtures:
            day=s["day"];clock={450:"07:30",453:"07:33",455:"07:35"}[leave]
            assert [(g["start"],g["end"]) for g in pub["gaps"] if g["day"]==day]==[(leave,870)]
            day_view(day);expect(v.locator(".issue-card").first).to_contain_text(clock+"–14:30")
            manager();tab(v,"checks");expect(v.locator(".issue-card").filter(has_text=clock+"–14:30").first).to_be_visible()
            expect(cell(s["person"],day)).to_contain_text("Unavailable" if route=="whole" else "07:30–"+clock)
            audit("departure" if route=="pay" else "booking",s["person"],record=s["id"])
        for version in [None,"4/1"]:
            if version:sign()
            for s,route,leave in fixtures:
                sick=7 if s["day"]<2 else 0
                pdf(s["person"],{0:{1:sick,4:0,9:sick}},version)
    elif case=="detached":
        s=allocate(rn,7,[[450,870]],"Early")
        manager(1);tab(v,"leave");act(v,"teamLeave");v.locator("#chooseLeaveStaff").select_option(rn)
        v.locator("#leaveDateMode").select_option("dates");v.locator("#leaveChoice0").select_option("work")
        v.locator("#lh0").fill("2");commit(v)
        bid=state()["ledger"]["bookings"][0]["id"]
        manager(1);v.locator(f'[data-edit="{s["id"]}"]').first.click()
        v.locator("#who").select_option("MH002");v.locator("#when").fill(iso(28));act(v,"save")
        expect(v.locator("#drawer")).to_be_hidden()
        frozen_issue=issue(4)
        decision("payrollWindow",start=4,length=4);sign();original=state()["ledger"]["closed"]
        decision("payrollWindow",start=0,length=4);pdf(rn,{1:{4:0,6:2}})
        manager(1);tab(v,"leave");v.locator(f'[data-booking="{bid}"]').click()
        v.locator("#lh0").fill("3");commit(v);pdf(rn,{1:{4:0,6:3}})
        sign()
        assert "lock" in decision("booking",422,id=bid,rows=[])["error"].lower()
        unlock()
        manager(1);tab(v,"leave");v.locator(f'[data-cancelbooking="{bid}"]').click();commit(v)
        pdf(rn,{1:{4:0,6:0}});pdf("MH002",{0:{4:7,6:0}},"8/1")
        expect(cell("MH002",28)).to_contain_text("07:30–14:30")
        assert frozen_issue in state()["ledger"]["publications"]
        assert original in state()["ledger"]["periods"]
        audit("booking",rn);audit("booking",rn,"blocked");audit("Edit shift","MH002")
    elif case=="titles":
        sid=decision("session",title="First Aid",day=0,mode="timed",start=540,end=600,people=[rn,"MH002"])["session"]
        attendance(sid,rn,"full");commit(v);old=issue()
        training(sid);v.locator("[data-editsession]").click();v.locator("#trTitle").fill("Fire Drill")
        v.locator("#trDay").fill(iso(7));commit(v)
        attendance(sid,rn,"full",week=1);v.locator("#attDate").select_option("original");commit(v)
        attendance(sid,"MH002","full",week=1);commit(v)
        for pid,day,title in [(rn,0,"First Aid"),("MH002",7,"Fire Drill")]:
            manager(day//7);row=v.locator(".personrow").filter(has_text=names[pid])
            expect(row.locator("td").nth(day%7)).to_contain_text(title)
            tab(v,"training");tab_control(v, "trainingStaff").select_option(pid)
            expect(v.locator(".listitem strong").first).to_have_text(title)
            issue(day//7);expect(cell(pid,day)).to_contain_text(title)
        spelling=decision("session",title="Fist Aid",day=2,mode="timed",start=600,end=660,people=["MH003"])["session"]
        attendance(spelling,"MH003","full");commit(v);original_spelling=issue()
        training(spelling);v.locator("[data-editsession]").click();v.locator("#trTitle").fill("First Aid");commit(v)
        expect(cell("MH003",2)).to_contain_text("Fist Aid")
        issue();expect(cell("MH003",2)).to_contain_text("First Aid")
        assert original_spelling in state()["ledger"]["publications"]
        for version in [None,"4/1"]:
            if version:sign()
            pdf(rn,{0:{5:1},1:{5:0}},version)
            pdf("MH002",{0:{5:0},1:{5:1}},version)
            pdf("MH003",{0:{5:1}},version)
        assert old in state()["ledger"]["publications"]
        audit("session",rn,record=sid);audit("attendance",rn,record=sid);audit("attendance","MH002",record=sid)
    else:
        raise ValueError(case)
    print("PASS",case,flush=True)


if __name__=="__main__":
    with sync_playwright() as p, launch_browser(p.chromium) as browser:
        if sys.argv[1]=="--postgres":
            with disposable_server() as (url,password):
                with_accounts(browser,url,password,workflows)
        else:
            with_accounts(browser,Path(sys.argv[1]).resolve().as_uri(),None,workflows)
