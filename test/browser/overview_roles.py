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
    expect(other.locator("#overviewRoleCount")).to_have_text("1 role selected")
    other.get_by_role("button", name="Use default roles").click()
    expect(other.locator("#overviewRoleCount")).to_have_text("3 roles selected")
    commit(other)
    assert "overviewRoles" not in request(second, "rota")["ledger"]
    navigate(second, "/overview?week=1")
    expect(other.locator('th[scope="row"]').filter(has_text="Registered Nurse")).to_have_count(3)
    expect(other.locator("thead")).to_contain_text("Target")
    decision("target", day=8, band="Early", counts={"Registered nurse":2})
    navigate(second, "/overview?week=1")
    nurse_row = other.locator(".cover-scroll tbody").first.locator("tr").filter(has_text="Registered Nurse")
    expect(nurse_row.locator("td").nth(0)).to_have_text("Varies")
    expect(nurse_row.locator("td").nth(1)).to_contain_text("0 / 1")
    expect(nurse_row.locator("td").nth(2)).to_contain_text("0 / 2")
    print("PASS settings save and persistence across weeks and managers, including hidden shortfalls", flush=True)


if __name__ == "__main__":
    with sync_playwright() as pw, launch_browser(pw.chromium) as browser, disposable_server() as (url, password):
        with_accounts(browser, url, password, run)
