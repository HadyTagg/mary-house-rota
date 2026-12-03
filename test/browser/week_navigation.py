"""Week controls keep their hit targets across changes of dates and planner content."""
from playwright.sync_api import expect, sync_playwright

from findings import disposable_server, launch_browser, tab
from review13 import iso, next_future_week, with_accounts


def run(page, manager, signer, other, reader, staff, navigate, request, decision):
    start = next_future_week()
    monday = start * 7
    request(page, "shift", dict(person="MH001", day=monday, kind="Early", parts=[[450, 870]]))
    decision("target", day=monday+2, band="Early", counts={"Registered nurse": 1})
    decision("session", day=monday+2, mode="direct", credit=30, title="Week navigation workshop", people=["MH002"])
    decision("publish", week=start, reason="Check published week navigation")
    request(page, "shift", dict(person="MH001", day=monday+7, kind="Early", parts=[[450, 870]]))
    decision("close", start=start+4, weeks=start+8)
    for host, view, path in [(page, manager, "/manager"), (reader, staff, "/planner")]:
        navigate(host, f"{path}?week={start}")
        date = view.locator("#jumpWeek")
        controls = [view.get_by_role("button", name=label) for label in ("Previous week", "Next week")] + [date]

        def positions():
            return [control.bounding_box() for control in controls]

        def check_week(number):
            expect(date).to_have_value(iso(monday + 7 * number))
            if path == "/manager":
                label = "Payroll locked" if 4 <= number < 8 else "Working rota"
                expect(view.locator(".rota-status")).to_have_text("Unpublished changes" if number == 1 else label)
            else:
                expect(view.locator("#publishedGrid")).to_be_visible()

        if path == "/manager":
            summary = view.get_by_role("group", name="Week summary")
            expect(summary.locator(".metric-icon svg")).to_have_count(3)
            expect(summary.locator(".metric").first).to_have_attribute("title", "1 person")
            expect(summary.locator(".metric-value").first).to_have_text("1")
            # Wednesday's target applies through Sunday in this week.
            gaps = summary.get_by_role("button", name="5 staffing gaps")
            gaps.click()
            expect(view.locator("#content .issue-card")).to_have_count(5)
            training = summary.get_by_role("button", name="1 group training session")
            expect(training).to_have_attribute("title", "Week navigation workshop · 1 booking")
            tab(view, "training")
            # A weekly summary should still open this week after using the all-dates filter.
            scope = view.locator("#trainingScope")
            if not scope.is_visible():
                view.locator(".booking-filter-toggle").click()
            scope.select_option("all")
            tab(view, "rota")
            training.click()
            expect(scope).to_have_value("week")
            expect(view.locator("#content")).to_contain_text("Week navigation workshop")
            tab(view, "rota")

        for width in [320, 390, 768, 1024, 1440]:
            host.set_viewport_size({"width": width, "height": 844})
            date.fill(iso(monday))
            check_week(0)
            baseline = positions()
            if path == "/manager":
                nav = view.locator(".week-title").bounding_box()
                counts = summary.bounding_box()
                actions = view.locator(".rota-intro > .actions").bounding_box()
                assert counts["y"] >= actions["y"] + actions["height"] - 1
                assert abs(counts["x"] - actions["x"]) <= 1
                assert abs(counts["width"] - actions["width"]) <= 1
                if width <= 390:
                    assert counts["y"] >= nav["y"] + nav["height"] - 1
                    items = summary.locator(".metric").all()
                    assert len({item.bounding_box()["y"] for item in items}) == 1
                if width >= 1024:
                    assert counts["x"] >= nav["x"] + nav["width"]
                    assert nav["y"] <= counts["y"] + counts["height"] / 2 <= nav["y"] + nav["height"]
                    scroller = view.locator(".rota-board .scroller")
                    height = scroller.bounding_box()["height"]
                    host.set_viewport_size({"width": width, "height": 964})
                    assert abs(scroller.bounding_box()["height"] - height - 120) <= 1
                    host.set_viewport_size({"width": width, "height": 844})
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
