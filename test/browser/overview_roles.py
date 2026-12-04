"""Shared overview role settings and whole-shift target status."""
from playwright.sync_api import expect, sync_playwright
from findings import act, commit, disposable_server, launch_browser
from review13 import with_accounts


def run(page, manager, second, other, reader, staff, navigate, request, decision):
    decision("target", day=0, band="Early", counts={"Registered nurse":1})
    navigate(page, "/settings?week=0")
    act(manager, "overviewRoles")
    choices = manager.locator('[name="overviewRole"]')
    expect(manager.get_by_label("Registered Nurse", exact=True)).to_be_checked()
    for choice in choices.all():
        choice.set_checked(choice.get_attribute("value") == "Chef")
    commit(manager)

    navigate(second, "/overview?week=1")
    expect(other.locator('th[scope="row"]')).to_have_text(["Chef"] * 3)
    shortage = other.locator('[data-cover-band="Early"][data-cover-index="0"]')
    expect(shortage).to_contain_text("Short")
    shortage.click()
    expect(other.locator("#drawer")).to_contain_text("Registered Nurse")
    expect(other.locator("#drawer")).to_contain_text("Shortfall in a role outside your selection")
    navigate(second, "/settings?week=1")
    act(other, "overviewRoles")
    expect(other.get_by_label("Chef", exact=True)).to_be_checked()
    expect(other.get_by_label("Registered Nurse", exact=True)).not_to_be_checked()
    print("PASS settings save and persistence across weeks and managers, including hidden shortfalls", flush=True)


if __name__ == "__main__":
    with sync_playwright() as pw, launch_browser(pw.chromium) as browser, disposable_server() as (url, password):
        with_accounts(browser, url, password, run)
