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
    decision("target", day=9, band="Daily", counts={"Chef":1, "Registered nurse":1})
    decision("target", day=12, band="Daily", counts={"Chef":0, "Registered nurse":0})
    people = request(page, "rota")["people"]
    for role, day in [("Chef",9), ("Registered nurse",9), ("Registered nurse",10)]:
        person = next(p["id"] for p in people if p["role"] == role)
        request(page, "shift", dict(person=person, day=day, kind="Custom", parts=[[600,780]]))
    navigate(second, "/overview?week=1")
    table = other.get_by_role("table", name="Shift staffing overview")
    daily = table.get_by_role("row", name="Daily cover", exact=False)
    expect(table.locator(".cover-band th")).to_have_text(["Early", "Late", "Night", "Daily cover"])
    expect(daily.locator("td")).to_have_text(["No target", "No target", "✓ Met", "↓ Chef · 1 short",
                                              "↓ 2 roles short", "No target", "No target"])
    daily.locator('[data-cover-index="3"]').click()
    for role, count in [("Chef","0 / 1"), ("Registered Nurse","1 / 1")]:
        expect(other.locator("#drawer p").filter(has_text=role)).to_contain_text(count)
    navigate(second, "/checks?week=1")
    expect(other.locator(".issue-card").filter(has_text="Chef needed").filter(has_text="Thu 10 Dec")).to_contain_text("0 of 1")
    expect(other.locator(".impact").filter(has_text="Thu 10 Dec · Daily cover · Registered Nurse")).to_contain_text("1 of 1")
    navigate(second, "/overview?week=2")
    expect(other.get_by_role("rowheader", name="Daily cover")).to_have_count(0)
    print("PASS Daily cover parity, hidden roles, effective dates and weeks without targets", flush=True)
    print("PASS settings save and persistence across weeks and managers, including hidden shortfalls", flush=True)


if __name__ == "__main__":
    with sync_playwright() as pw, launch_browser(pw.chromium) as browser, disposable_server() as (url, password):
        with_accounts(browser, url, password, run)
