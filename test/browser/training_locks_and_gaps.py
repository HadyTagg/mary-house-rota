"""Compare the manager's available actions with recorded duties and signed handovers."""
from tab_controls import tab_control
import sys
from pathlib import Path

from playwright.sync_api import expect, sync_playwright

from findings import expect_duty_row, act, commit, disposable_server, launch_browser, tab
from handover_pdf import assert_pdf_week, prepare_print, printed
from review13 import iso, with_accounts
from review15 import audit_events


def journey(case):
    def run(page, view, signer, other, reader, staff, navigate, request, decision):
        person = "MH002" if case == "stale" else "MH001"

        def state():
            return request(page, "rota")

        name = next(p["name"] for p in state()["people"] if p["id"] == person)

        def manager(week, host=page, screen=view):
            navigate(host, "/manager?week=" + str(week))
            expect(screen.locator("#jumpWeek")).to_have_value(iso(week*7))

        def pay(week, host=page, screen=view):
            manager(week, host, screen)
            tab(screen, "payroll")
            screen.locator("#payPerson").select_option(person)

        def sign(week, host=page, screen=view):
            pay(week, host, screen)
            act(screen, "closePay")
            commit(screen)

        def pdf(week, row, care, training, version=None):
            pay(week)
            if version:
                tab_control(view, "handoverChoice").select_option(version)
            prepare_print(view)
            act(view, "printPay")
            document = printed(page, view)
            assert name in document
            assert_pdf_week(document, row, {1:care+training, 4:care, 5:training})

        def issue(week):
            manager(week)
            act(view, "publish")
            view.locator("#pubReason").fill("Fictional cover check")
            commit(view)
            return state()["ledger"]["publications"][-1]

        def cell(day):
            navigate(reader, "/planner?week=" + str(day//7))
            return staff.locator(".personrow").filter(has_text=name).locator("td").nth(day%7)

        def course(day, start, end):
            return decision("session", title="Fictional workshop", people=[person], day=day,
                            mode="timed", context="auto", start=start, end=end)["session"]

        def open_session(day, sid):
            manager(day//7)
            tab(view, "training")
            view.locator(f'[data-session="{sid}"]').first.click()

        decision("payrollWindow", start=0, length=4)
        if case in ("direct", "corrected"):
            # These scenarios inspect operational gaps on Wednesday of fixture week zero.
            page.clock.set_fixed_time("2026-12-02T12:00:00Z")
            decision("target", band="Early", day=0, counts={"Registered nurse":1})
            corrected = case == "corrected"
            day = 1 if corrected else 2
            shift = request(page, "shift", dict(person=person, kind="Custom", day=day,
                            parts=[[1380,0]] if corrected else [[660,900]]))
            sid = course(2, 720, 780)
            original = issue(0)
            if corrected:
                pay(0)
                view.locator(f'[data-actual="{shift["id"]}"]').click()
                view.locator("#actStart").fill("11:00")
                view.locator("#actEnd").fill("15:00")
                view.locator("#actualDay").select_option("2")
                view.locator("#adjustReason").fill("Confirmed Wednesday duty")
                commit(view)
            open_session(2, sid)
            view.locator(f'[data-attend="{sid},{person}"]').click()
            commit(view)
            page.reload()
            for section in ("day", "checks"):
                manager(0)
                if section == "day":
                    view.locator('th [data-day="2"]').click()
                    panel = view.locator("#drawer")
                    expect(panel).to_contain_text("11:00–12:00 / 13:00–15:00")
                else:
                    tab(view, "checks")
                    panel = view.locator("#content")
                cards = panel.locator(".issue-card").filter(has_text="Wed 2 Dec")
                empty = cards.filter(has_text="07:30–11:00")
                expect(empty.get_by_role("button", name="Add cover")).to_be_visible()
                expect(empty.get_by_role("button", name="Review shift")).to_have_count(0)
                gap = cards.filter(has_text="12:00–13:00")
                expect(gap).to_contain_text("0 of 1")
                expect(gap.get_by_role("button", name="Add cover")).to_be_visible()
                expect(gap.locator("[data-edit]")).to_have_count(0)
                gap.get_by_text("Who counts towards cover?", exact=True).click()
                expect(gap.locator(".cover-people")).to_contain_text("In training: " + name)
                gap.get_by_role("button", name="Add cover").click()
                expect(view.locator("#start0")).to_have_value("12:00")
                expect(view.locator("#end0")).to_have_value("13:00")
                expect(view.locator("#who")).not_to_have_value(person)
            manager(0)
            chip=view.locator(f'.personrow [data-edit="{shift["id"]}"]').first
            card=chip.locator("..")
            card.locator("summary").click()
            expect(card.locator(".card-timeline li").filter(has_text="Training attended")).to_contain_text("12:00–13:00")
            issue(0)
            duty_cell=cell(day)
            for label,time in [("On duty","11:00–12:00"),("Training","12:00–13:00"),("On duty","13:00–15:00")]:
                expect_duty_row(duty_cell,"Wed 2 Dec" if corrected else None,label,time)
            expect(cell(2)).to_contain_text("Attended")
            assert original in state()["ledger"]["publications"]
            pdf(0, 0, 3, 1)
            sign(0)
            pdf(0, 0, 3, 1, "4/1")
            audit_events(page, view, navigate, request, "attendance", person, "completed",
                         "rowan.ellis", sid, first=iso(2), last=iso(2))
            print(case, "12:00–13:00 0/1, targeted cover action, 3 care + 1 training; earlier issue preserved")
            return

        request(page, "shift", dict(person=person, day=27, kind="Night", parts=[[1230,480]]))
        sid = course(28, 360, 420)
        open_session(28, sid)
        button = view.locator(f'[data-attend="{sid},{person}"]')
        button.click()
        view.locator("#attMode").select_option("absent")
        commit(view)
        original = issue(4)
        sign(0)
        sunday = state()["ledger"]["closed"]
        decision("payrollWindow", start=4, length=4)
        open_session(28, sid)
        button.click()
        save = view.locator('[data-action="commitDecision"]')
        expect(view.locator("#attMode")).to_have_value("absent")
        view.locator("#attMode").select_option("full")
        expect(view.locator("#decisionError")).to_contain_text("27 Dec 2026")
        expect(save).to_be_disabled()
        view.locator("#attMode").select_option("absent")
        expect(save).to_be_enabled()
        view.locator("#absenceReason").fill("Fictional absence")
        prior = state()["ledger"]["attendance"][sid+"-"+person]
        if case == "stale":
            sign(4, signer, other)
            monday = state()["ledger"]["closed"]
            save.click()
            expect(view.locator("#decisionError")).to_contain_text("24 Jan 2027")
            expect(save).to_be_disabled()
            assert state()["ledger"]["attendance"][sid+"-"+person] == prior
            assert state()["ledger"]["closed"] == monday
            rows = audit_events(page, view, navigate, request, "attendance", person, "blocked",
                                "rowan.ellis", sid, first=iso(28), last=iso(28))
            assert any(r["explanation"] == "Stale revision" for r in rows)
            pdf(4, 0, 0, 0, "8/1")
        else:
            commit(view)
            page.reload()
            open_session(28, sid)
            expect(view.locator("#drawer")).to_contain_text("0 minutes attended · 0 paid hours")
            assert state()["ledger"]["closed"] == sunday
            refusal = decision("attendance", 422, session=sid, person=person, attendanceMode="full")
            assert "27/12/2026" in refusal["error"]
            issue(4)
            staff_cell = cell(28)
            expect(staff_cell).not_to_contain_text("Attended")
            expect(staff_cell).not_to_contain_text("allowance")
            pdf(4, 0, 0, 0)
            sign(4)
            pdf(4, 0, 0, 0, "8/1")
            open_session(28, sid)
            expect(button).to_have_count(0)
            refusal = decision("attendance", 422, session=sid, person=person, attendanceMode="absent",
                               absenceReason="Fictional update")
            assert "24/01/2027" in refusal["error"]
            for outcome in ("completed", "blocked"):
                audit_events(page, view, navigate, request, "attendance", person, outcome, "rowan.ellis",
                             sid, first=iso(28), last=iso(28))
        assert original in state()["ledger"]["publications"]
        assert sunday in state()["ledger"]["periods"]
        pdf(0, 3, 11.5, 0, "4/1")
        print(case, "signed Sunday 11.5 care, Monday attendance 0, signed Monday paid",0)
    return run


if __name__ == "__main__":
    destination, case = sys.argv[1:]
    assert case in ("lock", "direct", "corrected", "stale")
    with sync_playwright() as pw, launch_browser(pw.chromium) as browser:
        if destination == "--postgres":
            with disposable_server() as (url, password):
                with_accounts(browser, url, password, journey(case))
        else:
            with_accounts(browser, Path(destination).resolve().as_uri(), None, journey(case))
