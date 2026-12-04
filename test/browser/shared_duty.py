"""One RN, one Night across periods, two entry histories and one dated absence."""
from tab_controls import tab_control
from datetime import date
from pathlib import Path
import sys
from playwright.sync_api import expect, sync_playwright
from findings import expect_duty_row, act, commit, disposable_server, launch_browser, tab
from handover_pdf import assert_pdf_week, prepare_print, printed
from review13 import iso, with_accounts
from review15 import audit_events


def overnight(page, view, second, other, reader, staff, navigate, request, decision):
    journey = "--journey" in sys.argv
    weeks = 5 if journey and page.url.startswith("file:") else 4
    following = weeks*7
    prior = following-1
    monday_label = date.fromisoformat(iso(following)).strftime("%a %-d %b")
    person = "MH001"
    name = next(p["name"] for p in request(page, "rota")["people"] if p["id"] == person)

    def manager(week):
        navigate(page, "/manager?week="+str(week))
        expect(view.locator(".personrow").first).to_be_visible()

    def issue(week):
        manager(week)
        act(view, "publish")
        view.locator("#pubReason").fill("Fictional Night cover review")
        commit(view)
        return request(page, "rota")["ledger"]["publications"][-1]

    def cell(v, index):
        return v.locator(".personrow").filter(has_text=name).locator("td").nth(index)

    def report(version, care, annual):
        manager(weeks-1)
        tab(view, "payroll")
        view.locator("#payPerson").select_option(person)
        if version:
            tab_control(view, "handoverChoice").select_option(version)
        prepare_print(view)
        act(view, "printPay")
        assert_pdf_week(printed(page, view), weeks-1, {1:11.5, 4:care, 6:annual})

    decision("payrollWindow", start=0, length=weeks)
    if journey:
        decision("target", day=7, band="Early", counts={"Registered nurse":1})
        nurses = ["MH002", "MH003"]
        first, backup = [request(page,"shift",dict(person=pid,kind="Early",day=7,parts=[[450,870]])) for pid in nurses]
        for host, v, shift in [(page,view,first),(second,other,backup)]:
            navigate(host,"/manager?week=1")
            v.locator(f'[data-edit="{shift["id"]}"]').first.click()
            v.locator("#end0").fill("12:00")
            expect(v.locator("#impact")).to_contain_text("minimum is met")
        act(other,"save")
        expect(other.locator("#drawer")).to_be_hidden()
        act(view,"save")
        expect(view.locator("#error")).to_contain_text("Review")
        expect(view.locator("#impact")).to_contain_text("12:00–14:30")
        expect(view.locator("#end0")).to_have_value("12:00")
        page.once("dialog",lambda dialog:dialog.accept())
        act(view,"close")
        expect(view.locator("#drawer")).to_be_hidden()
        before=issue(1)
        assert not any(g["day"]==7 and g["band"]=="Early" for g in before["gaps"])
        manager(1)
        view.locator(f'[data-edit="{first["id"]}"]').first.click()
        view.locator("#end0").fill("12:00")
        expect(view.locator("#impact")).to_contain_text("12:00–14:30")
        act(view,"save")
        expect(view.locator("#drawer")).to_be_hidden()
        after=issue(1)
        assert [(g["start"],g["end"],g["have"]) for g in after["gaps"] if g["day"]==7 and g["band"]=="Early"]==[(720,870,0)]
        manager(1)
        tab(view,"checks")
        expect(view.locator(".issue-card").filter(has_text="12:00–14:30").first).to_be_visible()
        for pid,sh,actor in [(nurses[0],first,"rowan.ellis"),(nurses[1],backup,"fixture.signer")]:
            events=audit_events(page,view,navigate,request,"Edit shift",pid,"completed",actor,record=sh["id"])
            assert len(events)==1
        sick=request(page,"shift",dict(person=nurses[0],day=8,kind="Early",parts=[[450,870]]))
        manager(1)
        view.locator(f'[data-edit="{sick["id"]}"]').first.click()
        view.locator("[data-sickness]").click()
        view.locator("#sickMode").select_option("left")
        view.locator("#sickTime").fill("07:35")
        commit(view)
        course=decision("session",day=9,mode="timed",start=600,end=605,title="Fictional five-minute drill",people=[nurses[1]])["session"]
        request(page,"shift",dict(person=nurses[1],day=9,kind="Early",parts=[[450,880]]))
        manager(1)
        tab(view,"training")
        view.locator(f'[data-session="{course}"]').first.click()
        view.locator(f'[data-attend="{course},{nurses[1]}"]').click()
        commit(view)
        issue(1)
        manager(1)
        view.locator('thead [data-day="9"]').click()
        expect(view.locator(".issue-card").filter(has_text="10:00–10:05").first).to_contain_text("0 of 1")
        navigate(reader,"/planner?week=1")
        expect(staff.locator(".personrow").filter(has_text="Fictional five-minute drill")).to_contain_text("Attended")
        # Check the delete confirmation while the same two independent accounts are active.
        late_day=following+7
        deletions=[request(page,"shift",dict(person=pid,kind="Early",day=late_day,parts=[[450,870]])) for pid in nurses]
        manager(late_day//7)
        view.locator(f'[data-edit="{deletions[0]["id"]}"]').first.click()
        view.locator("[data-withdraw]").click()
        view.locator("#withdrawReason").fill("Fictional cancellation reason")
        expect(view.locator("#drawer")).to_contain_text("No new or worsened shortfalls")
        state=request(second,"rota")
        request(second,"decision",dict(type="withdraw",id=deletions[1]["id"],rev=state["ledger"]["rev"],reason="Second manager release"))
        act(view,"commitDecision")
        expect(view.locator("#decisionError")).to_contain_text("Review the updated cover and pay")
        expect(view.locator("#drawer")).to_contain_text("07:30–14:30 · 0 of 1")
        expect(view.locator("#withdrawReason")).to_have_value("Fictional cancellation reason")
        # Another manager's unrelated allocation can now commit without changing that warning.
        request(second,"shift",dict(person="MH009",day=late_day+1,kind="Custom",parts=[[600,660]]))
        commit(view)
        assert not any(s["id"] in [item["id"] for item in deletions] for s in request(page,"rota")["shifts"])
    decision("target", day=prior, band="Night", counts={"Registered nurse":1})
    shift=request(page,"shift",dict(person=person,kind="Night",day=prior,parts=[[1230,480]]))
    if "--confirmed" in sys.argv:
        decision("actual", id=shift["id"], category="Care worked", actualDay=prior, start=1230, end=480, minutes=690, reason="Verify Night times")
    original=issue(weeks-1)
    manager(weeks)
    tab(view, "leave")
    tab_control(view, "leaveStaff").select_option(person)
    act(view,"teamLeave")
    view.locator("#leaveType").select_option("Annual leave")
    view.locator("#leaveDateMode").select_option("dates")
    for key in ["leaveFrom","leaveTo"]:
        view.locator("#"+key).fill(iso(following))
    view.locator("#leaveChoice0").select_option("off")
    view.locator("#ls0").fill("02:00")
    view.locator("#le0").fill("04:00")
    commit(view)

    manager(weeks-1)
    sunday=cell(view,6)
    print("Manager Sunday:",sunday.inner_text(),flush=True)
    expect(sunday).to_contain_text("00:00–02:00")
    expect(sunday).to_contain_text("Annual leave")
    expect(sunday).to_contain_text("04:00–08:00")
    manager(weeks)
    expect(cell(view,0)).not_to_contain_text("Annual leave")
    view.locator(f'thead [data-day="{following}"]').click()
    expect(view.locator(".issue-card").filter(has_text="02:00–04:00").first).to_contain_text("0 of 1")
    old=issue(weeks)
    gaps=[(g["start"],g["end"],g["have"]) for g in old["gaps"] if g["day"]==following and g["band"]=="Night" and g["start"]<480]
    assert gaps==[(120,240,0)],gaps
    navigate(reader,f"/planner?week={weeks}")
    expect(cell(staff,0).locator(".chip")).to_have_count(0)
    expect(cell(staff,0)).not_to_contain_text("Annual")
    issue(weeks-1)
    navigate(reader,f"/planner?week={weeks-1}")
    expect_duty_row(cell(staff,6),monday_label,"Unavailable","02:00–04:00")
    expect(cell(staff,6)).not_to_contain_text("Annual leave")
    report(None,9.5,2)
    act(view,"closePay")
    commit(view)
    report(f"{weeks}/1",9.5,2)
    state=request(page,"rota")
    booked=next(b for b in state["ledger"]["bookings"] if b["person"]==person)
    refused=decision("booking",422,id=booked["id"],rows=[])
    assert "locked" in refused["error"].lower()
    assert request(page,"rota")==state
    rejected=[]
    for day in [prior,following]:
        rows=audit_events(page,view,navigate,request,"booking",person,"blocked","rowan.ellis",record=shift["id"],first=iso(day),last=iso(day))
        rejected.append([row["id"] for row in rows])
    assert rejected[0]==rejected[1] and len(rejected[0])==1
    unrelated=request(page,"shift",dict(person="MH006",day=following+1,kind="Custom",parts=[[600,660]]))
    assert unrelated["id"]
    report(f"{weeks}/1",9.5,2)
    act(view,"unlockPay")
    view.locator("#unlockReason").fill("Review fictional cancellation")
    commit(view)
    manager(weeks)
    tab(view,"leave")
    tab_control(view, "leaveStaff").select_option(person)
    booking=view.locator(".listitem").filter(has_text=name)
    expect(booking).to_contain_text(monday_label)
    booking.locator("[data-cancelbooking]").click()
    expect(view.locator("#drawer")).to_contain_text(monday_label+" (2 h)")
    commit(view)
    issue(weeks-1)
    issue(weeks)
    navigate(reader,f"/planner?week={weeks-1}")
    expect_duty_row(cell(staff,6),monday_label,"On duty","00:00–08:00")
    report(None,11.5,0)
    act(view,"closePay")
    commit(view)
    report(f"{weeks}/2",11.5,0)
    report(f"{weeks}/1",9.5,2)
    if journey:
        for pid,expected in [(nurses[0],{1:11.5,4:4.5,9:7}),(nurses[1],{1:11.5,4:11.5,5:0})]:
            manager(1)
            tab(view,"payroll")
            view.locator("#payPerson").select_option(pid)
            tab_control(view, "handoverChoice").select_option(f"{weeks}/1")
            prepare_print(view)
            act(view,"printPay")
            assert_pdf_week(printed(page,view),1,expected)
    ledger=request(page,"rota")["ledger"]
    assert original in ledger["publications"] and old in ledger["publications"]
    audit_events(page,view,navigate,request,"booking",person,"completed","rowan.ellis",first=iso(following),last=iso(following))
    print("PASS Night cover, private staff issue, cancellation, two signed PDFs and audit CSV",flush=True)


if __name__=="__main__":
    with sync_playwright() as p, launch_browser(p.chromium) as browser:
        if sys.argv[1]=="--postgres":
            with disposable_server() as (url,password):
                with_accounts(browser,url,password,overnight)
        else:
            with_accounts(browser,Path(sys.argv[1]).resolve().as_uri(),None,overnight)
