"""Per-section role selections, daily counts and hidden shortages across managers."""
from playwright.sync_api import expect, sync_playwright
from findings import act, commit, disposable_server, launch_browser
from review13 import with_accounts


def run(page, manager, second, other, reader, staff, navigate, request, decision):
    decision("target", day=7, band="Early", counts={"Registered nurse":1})
    decision("target", day=9, band="Daily", counts={"Chef":1, "Registered nurse":1})
    decision("target", day=12, band="Daily", counts={"Chef":0, "Registered nurse":0})
    people = request(page, "rota")["people"]
    for role, day in [("Chef",9), ("Registered nurse",9), ("Registered nurse",10), ("Chef",12)]:
        person = next(p["id"] for p in people if p["role"] == role)
        request(page, "shift", dict(person=person, day=day, kind="Custom", parts=[[600,780]]))

    def section(view, name):
        return view.locator(".cover-scroll tbody").filter(has=view.get_by_role("rowheader", name=name, exact=True))
    navigate(second, "/overview?week=1")
    expect(section(other, "Daily cover").get_by_role("rowheader", name="Chef", exact=True)).to_be_visible()
    navigate(page, "/settings?week=1")
    act(manager, "overviewRoles")
    selections = {"Early":["Chef"], "Late":["Registered nurse"], "Night":[], "Daily":["Chef"]}
    for band, chosen in selections.items():
        manager.get_by_label("Overview section").select_option(band)
        for choice in manager.locator(f'[name="overviewRole{band}"]').all():
            choice.set_checked(choice.get_attribute("value") in chosen)
    # Revisit a section before saving all four choices together.
    manager.get_by_label("Overview section").select_option("Early")
    expect(manager.get_by_role("checkbox",name="Chef",exact=True)).to_be_checked()
    commit(manager)
    navigate(second, "/overview?week=1")
    for band, labels in [("Early",["Chef"]), ("Late",["Registered Nurse"]), ("Night",[]), ("Daily cover",["Chef"])]:
        expect(section(other,band).locator('th[scope="row"]')).to_have_text(labels)
    early = other.locator('[data-cover-band="Early"][data-cover-index="0"]')
    expect(early).to_contain_text("Short")
    early.click()
    expect(other.locator("#drawer")).to_contain_text("Shortfall in a role outside your selection")
    act(other,"close")

    group = section(other,"Daily cover")
    daily = group.locator(".cover-band")
    expect(daily.locator("td")).to_have_text(["No target", "No target", "✓ Met", "↓ Chef · 1 short",
                                              "↓ 2 roles short", "No target", "No target"])
    chef = group.get_by_role("row").filter(has=other.get_by_role("rowheader",name="Chef",exact=True))
    expect(chef.locator("td").nth(2)).to_have_text("1 / 1")
    expect(chef.locator("td").nth(3)).to_have_text("↓ 0 / 1")
    expect(chef.locator("td").nth(5)).to_have_text("1")
    daily.locator('[data-cover-index="4"]').click()
    for role in ["Chef","Registered Nurse"]:
        expect(other.locator("#drawer section").filter(has=other.get_by_role("heading",name=role))).to_contain_text("0 / 1")
    navigate(second, "/checks?week=1")
    expect(other.locator(".issue-card").filter(has_text="Chef needed").filter(has_text="Thu 10 Dec")).to_contain_text("0 of 1")
    expect(other.locator(".impact").filter(has_text="Thu 10 Dec · Daily cover · Registered Nurse")).to_contain_text("1 of 1")
    navigate(second, "/overview?week=2")
    expect(other.get_by_role("rowheader",name="Daily cover")).to_have_count(0)
    navigate(second, "/settings?week=2")
    act(other,"overviewRoles")
    for band, chosen in selections.items():
        other.get_by_label("Overview section").select_option(band)
        assert sorted(other.locator(f'[name="overviewRole{band}"]:checked').evaluate_all("(xs)=>xs.map(x=>x.value)")) == sorted(chosen)
    print("PASS independent role selections, daily rows and targets, hidden shortages, shared settings and empty selections",flush=True)


if __name__ == "__main__":
    with sync_playwright() as pw, launch_browser(pw.chromium) as browser, disposable_server() as (url, password):
        with_accounts(browser, url, password, run)
