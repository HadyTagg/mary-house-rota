"""Contract drafts, dated previews and effective weekly defaults through the manager UI."""
from playwright.sync_api import expect, sync_playwright
from findings import act, commit, disposable_server, launch_browser, tab
from review13 import iso, with_accounts


def run(page, view, signer, other, reader, staff, navigate, request, decision):
    person = "MH001"
    page.on("dialog", lambda dialog: dialog.accept())

    def editor(week):
        navigate(page, f"/manager?week={week}")
        tab(view, "staff")
        view.locator(f'[data-profile="{person}"]').click()
        view.locator(f'[data-contract="{person}"]').click()

    editor(0)
    mode = view.locator("#contractMode")
    hours = view.locator("#patternHours")
    preview = view.locator("#contractPreview li")
    mode.select_option("pattern")
    hours.fill("30, 36, 0, 37.5, 16, 24")
    mode.select_option("once")
    expect(hours).to_have_value("35")
    hours.fill("49")
    mode.select_option("pattern")
    expect(hours).to_have_value("30, 36, 0, 37.5, 16, 24")
    view.locator("#contractWeek").fill(iso(9))
    expect(preview.locator("strong")).to_have_text(["30 h","36 h","0 h","37.5 h"])
    commit(view)
    editor(2)
    expect(view.locator("#currentContract")).to_contain_text("Week 2 of 6")
    expect(hours).to_have_value("36")
    hours.fill("49")
    commit(view)
    editor(2)
    expect(view.locator("#currentContract")).to_contain_text("usual 36 h")
    mode.select_option("pattern")
    expect(hours).to_have_value("36, 0, 37.5, 16, 24, 30")
    expect(preview.first).to_contain_text("49 h")
    view.get_by_role("button", name="Cancel", exact=True).click()
    navigate(page, "/manager?week=2")
    expect(view.locator(".weekly-hours").filter(has_text="49 h contract").first).to_be_visible()
    tab(view, "leave")
    act(view, "teamLeave")
    view.locator("#chooseLeaveStaff").select_option(person)
    expect(view.locator("#weekHours")).to_have_value("49")
    view.locator("#leaveWeekStart").fill(iso(21))
    expect(view.locator("#weekHours")).to_have_value("0")
    view.get_by_role("button", name="Cancel", exact=True).click()
    editor(2)
    mode.select_option("restore")
    expect(hours).to_be_hidden()
    expect(preview.first).to_contain_text("36 h")
    expect(preview.first).to_contain_text("Was 49 h")
    view.locator("#contractWeek").fill(iso(21))
    expect(mode).to_have_value("once")
    expect(view.get_by_label("Hours this week")).to_be_visible()
    view.locator("#contractWeek").fill(iso(14))
    mode.select_option("restore")
    commit(view)
    editor(2)
    expect(hours).to_have_value("36")
    expect(view.locator('#contractMode option[value="restore"]')).to_have_js_property("disabled", True)
    navigate(page, "/manager?week=7")
    expect(view.locator('.personrow:has([data-new^="MH001,"]) .weekly-hours')).to_contain_text("30 h contract")


if __name__ == "__main__":
    with sync_playwright() as pw, launch_browser(pw.chromium) as browser, disposable_server() as (url, password):
        with_accounts(browser, url, password, run)
