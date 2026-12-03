"""Dated Split agreements and optional Night limits on PostgreSQL and the phone preview."""
from tab_controls import tab_control
import sys
from pathlib import Path
from playwright.sync_api import expect, sync_playwright
from findings import act, tab, commit, disposable_server, launch_browser
from review13 import iso, with_accounts
from review15 import audit_events
from handover_pdf import prepare_print, printed, assert_pdf_week


def workflows(page, view, signer, other, reader, staff, navigate, request, decision):
    def state():
        return request(page, "rota")

    names = {p["id"]: p["name"] for p in state()["people"]}

    def manager(week=0):
        navigate(page, "/manager?week=" + str(week))
        expect(view.locator(".personrow").first).to_be_visible()

    def agreement(pid, day, start, end, firm=True):
        manager(day // 7)
        tab(view, "staff")
        view.locator(f'[data-profile="{pid}"]').click()
        view.locator(f'[data-agreements="{pid}"]').click()
        buttons = view.locator("[data-agreement]")
        buttons.last.click()  # The existing agreement's Edit button follows Add.
        view.locator("#agreeFrom").fill(iso(day))
        view.locator("#agreeTo").fill(iso(27))
        if not view.locator("#agreeStart").is_visible():
            view.get_by_text("Shift types and times",exact=True).click()
        view.locator("#agreeStart").fill(start)
        view.locator("#agreeEnd").fill(end)
        view.locator("#firm").select_option("firm" if firm else "prefer")
        for item in view.locator('[name="ak"]').all():
            item.set_checked(item.get_attribute("value") in ["Split", "Night"])
        act(view,"commitDecision")
        expect(view.get_by_role("button",name="Add agreement")).to_be_visible()

    def publish(week, warning=None, blocked=False):
        manager(week)
        before = state()
        act(view, "publish")
        if warning:
            for marker in warning:
                expect(view.locator("#drawer .impact").first).to_contain_text(marker)
        view.locator("#pubReason").fill("Fictional issue check")
        if blocked:
            act(view, "commitDecision")
            expect(view.locator("#decisionError")).to_contain_text(warning[-1])
            assert state() == before
        else:
            commit(view)
            assert state()["ledger"]["publications"][:-1] == before["ledger"]["publications"]

    def input_shift(pid, day, kind, parts):
        manager(day // 7)
        act(view, "add")
        view.locator("#quickPerson").select_option(pid)
        view.locator("#quickDay").fill(iso(day))
        act(view, "quickDetails")
        view.locator("#kind").select_option(kind)
        for i, (start, finish) in enumerate(parts):
            view.locator(f"#start{i}").fill(start)
            view.locator(f"#end{i}").fill(finish)
        if kind == "Split":
            view.locator("#secondDayOffset").select_option("1")

    def allocation_rejected(text):
        for marker in text:
            expect(view.locator("#impact")).to_contain_text(marker)
        before = state()
        act(view, "save")
        expect(view.locator("#error")).to_contain_text(text[-1])
        assert state() == before

    def staff_cell(pid, day, times):
        navigate(reader, "/planner?week=" + str(day // 7))
        cell = staff.locator(".personrow").filter(has_text=names[pid]).locator("td").nth(day % 7)
        if times == "–":
            expect(cell).to_have_text(times)
        else:
            expect(cell).to_contain_text(times)

    def check_pay(pid, hours, signed=False):
        manager()
        tab(view, "payroll")
        view.locator("#payPerson").select_option(pid)
        if signed:
            tab_control(view, "handoverChoice").select_option("4/1")
            expect(view.locator(".period-dates")).to_contain_text("Signed v1")
        prepare_print(view)
        act(view, "printPay")
        assert_pdf_week(printed(page, view), 0, {1: hours, 4: hours})

    def audit(action, person, outcome):
        return audit_events(page, view, navigate, request, action, person, outcome, "rowan.ellis")

    decision("payrollWindow", start=0, length=4)
    if sys.argv[2] == "split":
        pid = "MH001"
        times = [("20:00", "22:00"), ("01:00", "03:00")]
        warning = ("Mon 7 Dec", "01:00–03:00", "09:00–17:00")
        source = request(page, "shift", dict(person=pid, day=-1, kind="Split", parts=[[1200,1320],[60,180]]))
        agreement(pid, 7, "09:00", "17:00")
        input_shift(pid, 6, "Split", times)
        allocation_rejected(warning)
        manager(-1)
        view.locator(f'[data-edit="{source["id"]}"]').first.click()
        view.locator("#when").fill(iso(6))
        allocation_rejected(warning)
        # The editor rejects locally. Exercise the stored validation and its audit as well.
        before = state()
        for fields in [{}, {"id": source["id"], "rev": source["rev"]}]:
            result = request(page, "shift", dict(person=pid, day=6, kind="Split", parts=source["parts"], **fields), 422)
            assert all(text in result["error"] for text in warning)
            assert state() == before
        manager(-1)
        act(view, "copyWeek")
        view.locator("#copyTo").fill(iso(0))
        act(view, "commitDecision")
        expect(view.locator("#decisionError")).to_contain_text(warning[-1])
        assert state() == before
        agreement(pid, 14, "09:00", "17:00")
        input_shift(pid, 6, "Split", times)
        act(view, "save")
        expect(view.locator("#drawer")).to_be_hidden()
        saved = next(s for s in state()["shifts"] if s["day"] == 6)
        for week in [0,1]:
            publish(week)
        frozen = state()["ledger"]["publications"]
        agreement(pid, 7, "09:00", "17:00")
        for week in [0,1]:
            publish(week, warning, True)
        staff_cell(pid, 6, "Mon 01:00–03:00")
        staff_cell(pid, 7, "–")
        agreement(pid, 7, "09:00", "17:00", firm=False)
        for week in [0,1]:
            publish(week, ("Preference", *warning))
        staff_cell(pid, 6, "20:00–22:00")
        staff_cell(pid, 6, "Mon 01:00–03:00")
        staff_cell(pid, 7, "–")
        agreement(pid, 7, "09:00", "17:00")
        manager()
        view.locator(f'[data-edit="{saved["id"]}"]').first.click()
        view.locator("#start1").fill("10:00")
        view.locator("#end1").fill("12:00")
        act(view, "save")
        expect(view.locator("#drawer")).to_be_hidden()
        for week in [0,1]:
            publish(week)
        staff_cell(pid, 6, "20:00–22:00")
        staff_cell(pid, 6, "Mon 10:00–12:00")
        staff_cell(pid, 7, "–")
        assert state()["ledger"]["publications"][:len(frozen)] == frozen
        check_pay(pid, 4)
        for action,person in [("Add shift",pid),("Edit shift",pid),("copyWeek",None),("publish",None)]:
            assert audit(action, person, "blocked")
        assert audit("agreement", pid, "completed")
    else:
        for pid,start,end,bad,warning in [
            ("MH001","20:00","",("19:59","08:00"),"earliest start is 20:00"),
            ("MH002","","08:00",("20:30","08:01"),"latest finish is 08:00"),
            ("MH003","20:00","08:00",None,None),
            ("MH004","","00:00",("20:30","00:01"),"latest finish is 00:00"),
        ]:
            finish = end if end == "00:00" else "08:00"
            agreement(pid, 6, start, end)
            if bad:
                input_shift(pid, 13, "Night", [("20:30", finish)])
                act(view, "save")
                expect(view.locator("#drawer")).to_be_hidden()
                publish(1)
                staff_cell(pid, 13, "20:30–"+finish)
                input_shift(pid, 6, "Night", [bad])
                allocation_rejected([warning])
                # Seed an already allocated out-of-bounds duty, then apply the agreement.
                agreement(pid, 14, start, end)
                input_shift(pid, 6, "Night", [bad])
                act(view, "save")
                expect(view.locator("#drawer")).to_be_hidden()
                publish(0)
                agreement(pid, 6, start, end)
                publish(0,[warning],True)
                staff_cell(pid, 6, "–".join(bad))
                s = next(s for s in state()["shifts"] if s["person"] == pid and s["day"] == 6)
                manager()
                view.locator(f'[data-edit="{s["id"]}"]').first.click()
                view.locator("#start0").fill("20:30")
                view.locator("#end0").fill(finish)
            else:
                input_shift(pid, 6, "Night", [("20:30", finish)])
            act(view, "save")
            expect(view.locator("#drawer")).to_be_hidden()
            publish(0)
            staff_cell(pid, 6, "20:30–"+finish)
            check_pay(pid, 3.5 if finish == "00:00" else 11.5)
        assert len(audit("publish", None, "blocked")) == 3
    manager()
    tab(view, "payroll")
    act(view, "closePay")
    commit(view)
    check_pay("MH001", 4 if sys.argv[2] == "split" else 11.5, signed=True)
    print("PASS", sys.argv[2], flush=True)


if __name__ == "__main__":
    with sync_playwright() as p, launch_browser(p.chromium) as browser:
        if sys.argv[1] == "--postgres":
            with disposable_server() as (url,password):
                with_accounts(browser,url,password,workflows)
        else:
            with_accounts(browser,Path(sys.argv[1]).resolve().as_uri(),None,workflows)
