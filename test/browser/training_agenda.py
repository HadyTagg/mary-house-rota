"""Check training agenda filters across booked and retained attendance dates."""
from playwright.sync_api import expect, sync_playwright

from findings import disposable_server, launch_browser
from review13 import with_accounts


def agenda(page, view, signer, other, reader, staff, navigate, request, decision):
    def book(title, day, people, start):
        return decision("session", title=title, day=day, people=people,
                        mode="timed", start=start, end=start + 60)["session"]

    mixed = book("Moving and handling", 0, ["MH001", "MH002"], 540)
    book("Refresher", 0, ["MH001"], 660)
    moved = book("Fire safety", 2, ["MH003"], 780)
    decision("attendance", session=mixed, person="MH001", attendanceMode="full")
    decision("attendance", session=moved, person="MH003", attendanceMode="full")
    decision("session", id=moved, title="Fire safety refresher", day=7, people=["MH003"],
             mode="timed", start=780, end=840)

    navigate(page, "/training?week=0")
    cards = view.locator(".training-session")
    status = view.locator("#trainingStatus")
    summary = view.get_by_role("region", name="Training summary")
    disclosure = summary.locator("summary")
    expect(disclosure).to_contain_text("Attendance details")
    expect(summary.locator("dl")).to_be_hidden()
    disclosure.press("Enter")
    def totals(sessions, people, pending, review):
        expect(summary.locator("strong")).to_have_text(str(sessions))
        expect(summary.locator("dl")).to_be_visible()
        expect(summary.locator("dd")).to_have_text([str(people), str(pending), str(review)])

    for width in (1440, 930, 375, 320):
        totals(3, 2, 2, 1)
        page.set_viewport_size({"width": width, "height": 844})
        expect(view.locator(".training-day")).to_have_count(2)
        record = cards.filter(has_text="Moving and handling").locator("details")
        record.locator("summary").press("Enter")
        expect(record.locator("li")).to_be_visible()
        record.locator("summary").press("Enter")
        toggle = view.locator(".booking-filter-toggle")
        if toggle.is_visible() and toggle.get_attribute("aria-expanded") == "false":
            toggle.click()
        expect(status).to_have_accessible_name("Attendance status")
        expect(status.locator("option:checked")).to_have_text("All sessions")
        expect(view.locator("#attendanceFilterHint")).to_have_count(0)
        expect(status).to_have_accessible_description("")
        status.select_option(label="Attendance to review")
        expect(view.locator("#attendanceFilterHint")).to_be_visible()
        expect(status).to_have_accessible_description("A booking changed after attendance was recorded. Check the affected record.")
        totals(1, 0, 0, 1)
        expect(cards).to_have_count(1)
        expect(cards).to_contain_text("Scheduled Mon 7 Dec")
        status.select_option(label="Attendance recorded")
        expect(cards).to_have_count(2)
        totals(2, 2, 1, 1)
        status.select_option(label="Attendance to record")
        totals(2, 2, 2, 0)
        status.select_option("all")
        assert view.locator("html").evaluate("e => e.scrollWidth <= e.clientWidth")

    view.locator("#trainingStaff").select_option("MH002")
    status.select_option("recorded")
    expect(view.locator(".directory-empty")).to_be_visible()
    totals(0, 0, 0, 0)
    view.get_by_role("button", name="Clear staff and attendance filters").click()
    expect(view.locator(".training-total")).to_be_focused()
    expect(cards).to_have_count(3)
    view.locator("#trainingStaff").select_option("MH002")
    status.select_option("pending")
    expect(cards).to_have_count(1)
    expect(cards.locator(".training-records")).to_have_count(0)
    totals(1, 1, 1, 0)
    disclosure.press("Space")
    expect(summary.locator("dl")).to_be_hidden()
    expect(summary.locator("strong")).to_be_visible()


if __name__ == "__main__":
    with sync_playwright() as pw, launch_browser(pw.chromium) as browser, disposable_server() as (url, password):
        with_accounts(browser, url, password, agenda)
