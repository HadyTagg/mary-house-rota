"""Week controls keep their hit targets across changes of dates and planner content."""
from playwright.sync_api import expect, sync_playwright

from findings import disposable_server, launch_browser
from review13 import iso, with_accounts


def run(page, manager, signer, other, reader, staff, navigate, request, decision):
    decision("publish", week=0, reason="Check published week navigation")
    decision("close", start=4, weeks=8)
    for host, view, path in [(page, manager, "/manager"), (reader, staff, "/planner")]:
        navigate(host, path + "?week=0")
        date = view.locator("#jumpWeek")
        controls = [view.get_by_role("button", name=label) for label in ("Previous week", "Next week")] + [date]

        def positions():
            return [control.bounding_box() for control in controls]

        def check_week(number):
            expect(date).to_have_value(iso(7 * number))
            if path == "/manager":
                expect(view.locator(".rota-status")).to_have_text("Payroll locked" if 4 <= number < 8 else "Working rota")
            else:
                expect(view.locator("#publishedGrid")).to_be_visible()

        for width in [320, 390, 768, 1024, 1440]:
            host.set_viewport_size({"width": width, "height": 844})
            date.fill(iso(0))
            check_week(0)
            baseline = positions()
            for index, weeks in [(1, range(1, 6)), (0, range(4, -1, -1))]:
                box = baseline[index]
                for week in weeks:
                    host.mouse.click(box["x"] + box["width"] / 2, box["y"] + box["height"] / 2)
                    check_week(week)
                    expect(controls[index]).to_be_focused()
                    assert positions() == baseline, (path, width, week, baseline, positions())


if __name__ == "__main__":
    with sync_playwright() as pw, launch_browser(pw.chromium) as browser, disposable_server() as (url, password):
        with_accounts(browser, url, password, run)
