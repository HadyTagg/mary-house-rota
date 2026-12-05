"""Show the remaining Monday duty when a Night starts with Sunday leave (MHR-155)."""
from tab_controls import tab_control
import sys
from pathlib import Path
from playwright.sync_api import expect, sync_playwright
from findings import act, commit, disposable_server, launch_browser, tab
from handover_pdf import assert_pdf_week, prepare_print, printed
from review13 import iso, with_accounts
from review15 import audit_events


def run(page, view, other, other_view, reader, staff, navigate, request, decision):
    def manager(week):
        navigate(page, "/manager?week="+str(week))
        expect(view.locator(".personrow").first).to_be_visible()

    def publish(week):
        manager(week)
        act(view,"publish")
        view.locator("#pubReason").fill("Fictional checks at payroll boundary")
        commit(view)
        return request(page,"rota")["ledger"]["publications"][-1]

    people = ("MH001","MH002")
    names = {p["id"]:p["name"] for p in request(page,"rota")["people"]}
    decision("payrollWindow",start=0,length=4)
    decision("target",day=27,band="Night",counts={"Registered nurse":2})
    for person in people:
        shift=request(page,"shift",dict(person=person,kind="Night",day=27,parts=[[1230,480]]))
        if person==people[1]:
            manager(3)
            tab(view,"payroll")
            view.locator("#payPerson").select_option(person)
            view.locator(f'[data-actual="{shift["id"]}"]').click()
            view.locator("#actStart").fill("20:30")
            view.locator("#actEnd").fill("08:00")
            view.locator("#actualDay").select_option("27")
            view.locator("#adjustReason").fill("Fictional observation of the same planned hours")
            commit(view)
    previous=[publish(week) for week in (3,4)]
    for person in people:
        manager(3)
        tab(view,"leave")
        tab_control(view, "leaveStaff").select_option(person)
        act(view,"teamLeave")
        view.locator("#leaveType").select_option("Compassionate leave")
        view.locator("#leaveDateMode").select_option("dates")
        view.locator("#leaveFrom").fill(iso(27))
        view.locator("#leaveTo").fill(iso(27))
        view.locator("#ls0").fill("20:30")
        view.locator("#le0").fill("02:00")
        expect(view.locator("#lh0")).to_have_value("5.5")
        commit(view)

    issue={w:publish(w) for w in (3,4)}
    public={}
    private={}
    for week,day in [(3,6),(4,0)]:
        manager(week)
        navigate(reader,"/planner?week="+str(week))
        for pid in people:
            def slot(surface):
                return surface.locator(".personrow").filter(has_text=names[pid]).locator("td").nth(day)
            expect(slot(staff)).to_be_visible()
            if week==4:
                for surface in [view,staff]:
                    expect(slot(surface).locator(".planner-card")).to_have_count(0)
            if week==3:
                expect(slot(view).get_by_role("img",name="Cover gap",exact=False)).to_have_count(0)
                expect(slot(view).locator("summary")).to_contain_text("5 h 30 min")
                for surface in [view,staff]:
                    card=slot(surface)
                    expect(card.locator(".card-breakdown")).to_be_hidden()
                    card.locator("summary").click()
                    expect(card.locator(".card-breakdown")).to_be_visible()
            if week==3:
                for surface in [view,staff]:
                    after_midnight=slot(surface).locator(".card-timeline li").filter(has_text="00:00–02:00")
                    expect(after_midnight.locator(".timeline-date")).to_have_text("Mon 28 Dec")
                    expect(after_midnight.locator(".timeline-duration")).to_have_text("2h")
            private[pid,week]=slot(view).inner_text()
            public[pid,week]=slot(staff).inner_text()
    print("staff:",public,"manager:",private,flush=True)
    for pid in people:
        assert "Unavailable" in public[pid,3] and "00:00–02:00" in public[pid,3]
        assert "Compassionate" not in public[pid,3] and "02:00–08:00" in public[pid,3]
        assert "Compassionate leave" in private[pid,3] and "02:00–08:00" in private[pid,3]
    assert all(prev in request(page,"rota")["ledger"]["publications"] for prev in previous)
    gaps=[g for g in issue[4]["gaps"] if g["day"]==28 and g.get("shiftDay")==27]
    assert [(g["start"],g["end"],g["have"],g["need"]) for g in gaps]==[(0,120,0,2)],gaps
    manager(4)
    view.locator('thead [data-day="28"]').click()
    expect(view.locator(".issue-card").filter(has_text="00:00–02:00")).to_contain_text("0 of 2")
    for pid in people:
        expect(view.locator(".dayline").filter(has_text=names[pid])).to_contain_text("02:00–08:00")
    for signed in (False,True):
        manager(3)
        tab(view,"payroll")
        if signed:
            act(view,"closePay")
            commit(view)
        for pid in people:
            view.locator("#payPerson").select_option(pid)
            prepare_print(view)
            act(view,"printPay")
            assert_pdf_week(printed(page,view),3,{1:11.5,4:6,7:5.5})
    for pid in people:
        audit_events(page,view,navigate,request,"booking",pid,"completed","rowan.ellis",first=iso(27),last=iso(27))
    print("PASS dated return and private leave on both rota views, exact RN gap, original staff issues, open/signed 6 care + 5.5 leave and booking audit/CSV",flush=True)


if __name__=="__main__":
    with sync_playwright() as p, launch_browser(p.chromium) as browser:
        if sys.argv[1]=="--postgres":
            with disposable_server() as (url,password):
                with_accounts(browser,url,password,run)
        else:
            with_accounts(browser,Path(sys.argv[1]).resolve().as_uri(),None,run)
