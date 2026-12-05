"""A filtered view of a multi-week booking keeps its full dates on cancellation."""
from playwright.sync_api import expect, sync_playwright
from findings import act, commit, disposable_server, launch_browser, login
from review13 import iso


def check_booking(page, url, password):
    page.goto(url + "/leave?week=0")
    login(page, "rowan.ellis", password)
    drawer = page.locator("#drawer")
    act(page, "teamLeave")
    drawer.locator("#chooseLeaveStaff").select_option("MH001")
    drawer.locator("#leaveDateMode").select_option("dates")
    drawer.locator("#leaveTo").fill(iso(7))
    for day in (0, 2, 7):
        drawer.locator(f"#lh{day}").fill("2")
    for day in (1, 3, 4, 5, 6):
        drawer.locator(f"#inc{day}").uncheck()
        expect(drawer.locator(f"#lh{day}")).to_be_hidden()
    commit(page)

    record = page.locator(".leave-item")
    expect(page.locator(".leave-total > strong")).to_have_text("4 h")
    expect(record).to_contain_text("Part of a longer booking")
    record.locator("summary").click()
    expect(record.locator("li")).to_have_count(2)
    record.get_by_role("button", name="Cancel booking").click()
    expect(drawer.locator("summary")).to_contain_text("3 dates · 6 h")
    expect(drawer).to_contain_text("Only the leave credit is removed.")
    act(page, "close")

    page.locator("#leaveScope").select_option("all")
    expect(page.locator(".leave-total > strong")).to_have_text("6 h")
    expect(record).not_to_contain_text("Part of a longer booking")
    record.get_by_role("button", name="Cancel booking").click()
    commit(page)
    expect(page.get_by_text("No leave in this view")).to_be_visible()
    expect(page.locator(".leave-total > strong")).to_have_text("0 h")


if __name__ == "__main__":
    with sync_playwright() as pw, launch_browser(pw.chromium) as browser, disposable_server() as (url, password):
        check_booking(browser.new_page(viewport={"width": 1280, "height": 900}), url, password)
