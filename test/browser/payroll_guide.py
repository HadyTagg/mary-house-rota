"""Check the guide's example against an actual handover and its printed hours."""
import sys
from pathlib import Path
from playwright.sync_api import expect, sync_playwright
from findings import act, disposable_server, launch_browser
from handover_pdf import assert_pdf_week, prepare_print, printed
from review13 import with_accounts
from tab_controls import tab_control


def run(page, view, signer, other, reader, staff, navigate, request, decision):
    person = "MH001"
    decision("payrollWindow", start=0, length=4)
    decision("contract", person=person, week=0, once=True, pattern=[35*60])
    for day in range(3):
        request(page, "shift", dict(person=person, day=day, kind="Custom", parts=[[480, 960]]))
    saturday = request(page, "shift", dict(person=person, day=5, kind="Custom", parts=[[480, 840]]))
    decision("exceptionalPay", person=person, day=5, id=saturday["id"], extraPaid=60, reason="Approved hour")
    session = decision("session", people=[person], day=3, mode="timed", start=540, end=660, title="Training")
    decision("attendance", session=session["session"], person=person, attendanceMode="full")
    decision("booking", person=person, category="Annual leave", rows=[dict(day=4, leave=300)])

    summary = view.get_by_role("region", name="Payroll summary")

    def check_summary():
        cells = view.locator("#payReport tfoot td").all_text_contents()
        contract, total, variance, overtime = map(float, cells[:4])
        def amount(value):
            return f"{value:,.2f}".rstrip("0").rstrip(".") + " h"
        difference = "Below contract" if variance < 0 else "Above contract" if variance > 0 else "Contract difference"
        expect(summary.locator("strong")).to_have_text(amount(total))
        expect(summary.locator("dl")).to_be_visible()
        expect(summary.locator("dt")).to_have_text(["Contracted hours", difference, "Overtime hours"])
        expect(summary.locator("dd")).to_have_text([amount(contract), amount(abs(variance)), amount(overtime)])

    def open_report():
        navigate(page, "/payroll?week=0")
        expect(summary).to_be_visible()
        expect(summary.locator("dl")).to_be_hidden()
        expect(summary.locator("summary")).to_contain_text("Hours details")
        summary.locator("summary").press("Enter")
        check_summary()
        expect(summary.locator("small")).to_have_text("1 person with payroll hours")
        view.locator("#payPerson").select_option(person)
        check_summary()
        name = view.locator("#payReport caption").inner_text().split(" · ")[0]
        expect(summary.locator("small")).to_have_text(name)

    guide = view.locator(".pay-rules")
    expected = {0:35, 1:38, 2:3, 3:2, 4:30, 5:2, 6:5, 10:6, 11:1, 12:0, 13:0}
    for signed in [False, True]:
        if signed:
            decision("close", start=0, weeks=4)
        open_report()
        guide.locator("summary").click()
        example = guide.locator(".pay-example")
        for amount in ["38 total hours", "+3 h variance", "2 h overtime"]:
            expect(example).to_contain_text(amount)
        guide.locator("summary").click()
        prepare_print(view)
        act(view, "printPay")
        pdf = printed(page, view)
        assert "Worked example" in pdf
        assert_pdf_week(pdf, 0, expected)

    if view == page:
        # Earlier versions could exclude leave and omit the qualifying subtotal.
        def earlier_handover(route):
            response = route.fetch()
            state = response.json()
            for snapshot in [state["ledger"]["closed"], *state["ledger"]["periods"]]:
                snapshot["payRules"] = 3
                report = next(p for p in snapshot["report"] if p["id"] == person)
                for row in [report["rows"][0], report["total"]]:
                    row.pop("Overtime qualifying", None)
                    row["Overtime"] = 0
            route.fulfill(json=state)

        page.route("**/api/rota", earlier_handover)
        open_report()
        tab_control(view, "handoverChoice").select_option("4/1")
        check_summary()
        expect(summary.locator("dd").last).to_have_text("0 h")
        guide.locator("summary").click()
        expect(guide).to_contain_text("Historical handover")
        expect(guide.locator(".pay-example")).to_have_count(0)
        view.locator(".threshold summary").click()
        expect(view.locator(".threshold p").first).to_have_text("Week 1 · 35 h contracted · 0 h overtime")
        prepare_print(view)
        act(view, "printPay")
        pdf = printed(page, view)
        assert "Historical handover" in pdf and "Worked example" not in pdf
        assert_pdf_week(pdf, 0, {**expected, 3:0})
    print("PASS payroll calculation guide and printed handover", flush=True)


if __name__ == "__main__":
    with sync_playwright() as p, launch_browser(p.chromium) as browser:
        if len(sys.argv) == 1 or sys.argv[1] == "--postgres":
            with disposable_server() as (url, password):
                with_accounts(browser, url, password, run)
        else:
            target = sys.argv[1]
            url = target if target.startswith(("http://", "https://")) else Path(target).resolve().as_uri()
            with_accounts(browser, url, None, run)
