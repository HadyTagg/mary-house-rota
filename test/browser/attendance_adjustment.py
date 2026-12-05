"""Exercise the cross-period Leave lock and the figures shown before Payroll saves."""
from tab_controls import tab_control
import json
import sys
from pathlib import Path
from uuid import uuid4
from playwright.sync_api import expect, sync_playwright
from findings import expect_duty_row, act, commit, disposable_server, launch_browser, tab
from handover_pdf import assert_pdf_week, prepare_print, printed
from review13 import iso, with_accounts
from review15 import audit_events


def checks(page, view, signer, other, reader, staff, navigate, request, decision):
    def state():
        return request(page, "rota")

    def manager(week=0, host=page, screen=view):
        navigate(host, "/manager?week="+str(week))
        expect(screen.locator(".personrow").first).to_be_visible()

    def allocate(pid, day, kind, parts):
        return request(page, "shift", dict(person=pid, day=day, kind=kind, parts=parts))

    def pay(pid, host=page, screen=view):
        manager(host=host, screen=screen)
        tab(screen, "payroll")
        screen.locator("#payPerson").select_option(pid)

    def adjust(s):
        pay(s["person"])
        view.locator(f'[data-actual="{s["id"]}"]').click()

    def confirm(s, paid, weekend):
        expect(view.locator("#actualHours")).to_have_value(str(paid))
        expect(view.locator("#actualPremium")).to_have_text(f"{weekend} weekend hours before training deductions.")
        view.locator("#adjustReason").fill("Fictional attendance evidence")
        commit(view)
        record=next(a for a in state()["ledger"]["actuals"] if a["id"]==s["id"])
        assert (record["minutes"], record["weekend"])==(paid*60, weekend*60)
        return record

    def pdf(pid, week, values, version=None):
        pay(pid)
        if version:
            tab_control(view, "handoverChoice").select_option(version)
        prepare_print(view)
        act(view, "printPay")
        assert_pdf_week(printed(page, view), week, values)

    def publish(week):
        manager(week)
        act(view, "publish")
        view.locator("#pubReason").fill("Fictional team issue")
        commit(view)
        return state()["ledger"]["publications"][-1]

    names={p["id"]:p["name"] for p in state()["people"]}

    def cell(pid, day):
        navigate(reader, "/planner?week="+str(day//7))
        return staff.locator(".personrow").filter(has_text=names[pid]).locator("td").nth(day%7)

    decision("payrollWindow", start=0, length=4)
    if sys.argv[2]=="locks":
        night=allocate("MH001", 27, "Night", [[1230,480]])
        linked=allocate("MH002", 27, "Night", [[1230,480]])
        midnight=allocate("MH003", 27, "Night", [[1230,0]])
        minute=allocate("MH004", 27, "Night", [[1230,1]])
        corrected=allocate("MH005", 26, "Night", [[1230,480]])
        adjust(corrected)
        view.locator("#actStart").fill("20:30")
        view.locator("#actEnd").fill("08:00")
        view.locator("#actualDay").select_option("27")
        confirm(corrected, 11.5, 11.5)
        credit=allocate("MH006",27,"Night",[[1230,480]])
        decision("booking",person=credit["person"],category="Annual leave",rows=[dict(day=27,creditShift=credit["id"],leave=120)])
        booking=next(b["id"] for b in state()["ledger"]["bookings"] if b["person"]==credit["person"])
        original=publish(3)
        expect(cell("MH001",27)).to_contain_text("20:30")
        for s in [night,minute,midnight,corrected]:
            # Simulate an attendance-based leave entry from the older Payroll editor.
            decision("actual",id=s["id"],category="Compassionate leave",minutes=s["credit"],reason="Historical payroll leave")
        manager(3)
        tab(view,"leave")
        tab_control(view, "leaveStaff").select_option(linked["person"])
        act(view,"teamLeave")
        view.locator("#leaveType").select_option("Compassionate leave")
        view.locator("#leaveDateMode").select_option("dates")
        for field in ["leaveFrom","leaveTo"]:
            view.locator("#"+field).fill(iso(27))
        expect(view.locator("#lh0")).to_have_value("11.5")
        commit(view)
        publish(3)
        expect(cell("MH001",27)).to_contain_text("Unavailable")
        expect(cell("MH002",27)).not_to_contain_text("Compassionate")
        for s in [night,linked]:
            pdf(s["person"],3,{1:11.5,4:0,7:11.5})
        decision("payrollWindow",start=4,length=4)

        def entry(s):
            manager(3)
            tab(view,"leave")
            tab_control(view, "leaveStaff").select_option(s["person"])
            return view.locator(".listitem").filter(has_text=names[s["person"]])

        entry(night).get_by_role("button",name="View recorded leave").click()
        view.get_by_role("button",name="Amend recorded leave").click()
        view.locator("#category").select_option("Maternity leave")
        view.locator("#adjustReason").fill("Private fictional amendment")
        pay("MH001",signer,other)
        act(other,"closePay")
        commit(other)
        signed=state()
        act(view,"commitDecision")
        expect(view.locator("#decisionError")).to_contain_text("Another manager")
        assert state()==signed
        for s in [night,linked,minute,corrected,credit]:
            row=entry(s)
            expect(row).to_contain_text("Signed off")
            expect(row.locator("button")).to_have_text("View booking" if s in [linked,credit] else "View recorded leave")
            row.locator("button").click()
            drawer = view.get_by_role("dialog")
            expect(drawer).to_contain_text("Payroll locked")
            expect(drawer).to_contain_text("28 Dec 2026")
            expect(drawer).to_contain_text("24 Jan 2027")
            expect(drawer).to_contain_text("2 h" if s==credit else "11.5 h" if s!=minute else "3.5 h")
            expect(view.locator("#drawer [data-actual],#drawer [data-departure],#drawer [data-action=commitDecision]")).to_have_count(0)
            act(view,"close")
        entry(midnight).get_by_role("button",name="View recorded leave").click()
        expect(view.get_by_role("button",name="Amend recorded leave")).to_be_enabled()
        act(view,"close")
        refused=decision("actual",422,id=night["id"],category="Maternity leave",minutes=690,reason="Private fictional direct request")
        assert "28/12/2026" in refused["error"] and state()==signed
        ids=[]
        for day in [27,28]:
            rows=audit_events(page,view,navigate,request,"actual","MH001","blocked","rowan.ellis",night["id"],first=iso(day),last=iso(day))
            assert len(rows)==2 and all(row["record"]==night["id"] for row in rows)
            assert all(json.loads(row["spans"])==[[27,28]] for row in rows)
            details={event["id"]:event for event in (json.loads(text) for text in view.locator(".audit-row pre").all_text_contents())}
            for row in rows:
                detail=details[row["id"]]
                assert detail["record"]==row["record"] and detail["spans"]==json.loads(row["spans"])
                assert detail["actor"]["username"]=="rowan.ellis" and detail["people"]==["MH001"]
                assert detail["explanation"]==row["explanation"]
            assert "Payroll locked" in {row["explanation"] for row in rows}
            assert "Private fictional" not in str(rows)
            ids.append({row["id"] for row in rows})
        assert ids[0]==ids[1]
        assert not request(page,"audit",dict(action="actual",person="MH001",q=night["id"],first=iso(29),last=iso(29),outcome="blocked"))["rows"]
        credit_error=decision("booking",422,id=booking,rows=[])
        assert "28/12/2026" in credit_error["error"] and state()==signed
        credit_ids=[]
        for day in [27,28]:
            rows=audit_events(page,view,navigate,request,"booking","MH006","blocked","rowan.ellis",credit["id"],first=iso(day),last=iso(day))
            assert len(rows)==1 and json.loads(rows[0]["spans"])==[[27,28]] and rows[0]["explanation"]=="Payroll locked"
            credit_ids.append(rows[0]["id"])
        assert credit_ids[0]==credit_ids[1]
        pay("MH001",signer,other)
        act(other,"unlockPay")
        other.locator("#unlockReason").fill("Approve revised fictional classification")
        commit(other)
        entry(night).get_by_role("button",name="View recorded leave").click()
        view.get_by_role("button",name="Amend recorded leave").click()
        view.locator("#category").select_option("Maternity leave")
        confirm(night,11.5,0)
        pay("MH001",signer,other)
        act(other,"closePay")
        commit(other)
        for version in ["8/1","8/2"]:
            pdf("MH001",0,{1:0,4:0,7:0,8:0},version)
        decision("payrollWindow",start=0,length=4)
        pdf("MH001",3,{1:11.5,4:0,7:0,8:11.5})
        pay("MH001")
        act(view,"closePay")
        commit(view)
        pdf("MH001",3,{1:11.5,4:0,7:0,8:11.5},"4/1")
        assert original in state()["ledger"]["publications"]
        assert signed["ledger"]["closed"] in state()["ledger"]["periods"]
        print("PASS both Leave routes, 00:00 editable, 00:01 and corrected Saturday protected, two managers, stale and locked records, both dated CSV IDs, unlock/re-sign and originating 11.5-hour PDF",flush=True)
        return

    tiny=allocate("MH001",0,"Custom",[[450,455]])
    adjust(tiny)
    expect(view.locator("#actualDates")).to_contain_text("07:30–07:35")
    assert confirm(tiny,0,0)["intervals"]==[[450,455]]
    adjust(tiny)
    view.locator("#actStart").fill("07:30")
    view.locator("#actEnd").fill("07:35")
    expect(view.locator("#actualDates")).to_contain_text("07:30–07:35")
    assert confirm(tiny,0,0)["intervals"]==[[450,455]]
    adjust(tiny)
    view.locator("#noWork").check()
    expect(view.locator("#actualDates")).to_have_text("No worked interval.")
    assert confirm(tiny,0,0)["intervals"] is None
    split=allocate("MH002",0,"Split",[[450,454],[600,604]])
    adjust(split)
    assert confirm(split,0.25,0)["minutes"]==15
    adjust(split)
    view.locator("#actEnd2").fill("10:03")
    assert confirm(split,0,0)["intervals"]==[[450,454],[600,603]]
    thurs=allocate("MH003",3,"Custom",[[1380,60]])
    fri=allocate("MH004",4,"Custom",[[840,1020]])
    for cutoff,weekend in [(840,3),(855,2.75)]:
        decision("shiftTimes",day=4,times={"Early":[450,870],"Late":[cutoff,1260],"Long day":[450,1260],"Night":[1230,480]})
        adjust(thurs)
        view.locator("#actStart").fill("14:00")
        view.locator("#actEnd").fill("17:00")
        view.locator("#actualDay").select_option("4")
        confirm(thurs,3,weekend)
        adjust(fri)
        confirm(fri,3,weekend)
        for s in [thurs,fri]:
            pdf(s["person"],0,{4:3,10:weekend})
    moved=allocate("MH005",6,"Split",[[1200,1320],[60,180]])
    adjust(moved)
    view.locator("#actualDay").select_option("7")
    view.locator("#actualSecondDay").select_option("1")
    expect(view.locator("#actualDates")).to_contain_text("Mon 7 Dec 20:00–22:00 / Tue 8 Dec 01:00–03:00")
    confirm(moved,4,0)
    adjust(moved)
    confirm(moved,4,0)
    publish(0)
    expect_duty_row(cell("MH005",6),"Mon 7 Dec","On duty","20:00–22:00")
    expect_duty_row(cell("MH005",6),"Tue 8 Dec","On duty","01:00–03:00")
    publish(1)
    for day in (7,8):
        expect(cell("MH005",day).locator(".chip")).to_have_count(0)
    pdf("MH005",0,{4:4,10:0})
    adjust(moved)
    view.locator("#actStart").fill("")
    view.locator("#actEnd").fill("")
    confirm(moved,2,0)
    payload=dict(type="actual",id=moved["id"],category="Care worked",minutes=120,parts=[[60,180]],actualDay=8,singleSecondOffset=1,
                 noWork=False,reason="Fictional retry",rev=state()["ledger"]["rev"],operation=str(uuid4()))
    first=request(page,"decision",payload)
    saved=state()
    assert first==request(page,"decision",payload) and saved==state()
    publish(0)
    expect(cell("MH005",6).locator(".timeline-clock")).to_have_text(["01:00–03:00"])
    expect_duty_row(cell("MH005",6),"Tue 8 Dec","On duty","01:00–03:00")
    pay("MH005")
    act(view,"closePay")
    commit(view)
    for pid,expected in [("MH001",{4:0}),("MH002",{4:0}),("MH003",{4:3,10:2.75}),("MH004",{4:3,10:2.75}),("MH005",{4:2,10:0})]:
        pdf(pid,0,expected,"4/1")
    pdf("MH005",1,{4:0},"4/1")
    print("PASS displayed, saved and printed credits for short work, combined Split, both Friday cutoffs, corrected Monday/Tuesday, second-only and exact retry",flush=True)


if __name__=="__main__":
    with sync_playwright() as p, launch_browser(p.chromium) as browser:
        if sys.argv[1]=="--postgres":
            with disposable_server() as (url,password):
                with_accounts(browser,url,password,checks)
        else:
            with_accounts(browser,Path(sys.argv[1]).resolve().as_uri(),None,checks)
