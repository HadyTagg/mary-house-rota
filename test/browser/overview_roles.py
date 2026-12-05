"""Per-section role selections, daily counts and hidden shortages across managers."""
import re
from playwright.sync_api import expect, sync_playwright
from findings import act, commit, disposable_server, launch_browser
from review13 import with_accounts


def run(page, manager, second, other, reader, staff, navigate, request, decision):
    # Staffing checks only list current and upcoming gaps. Keep the fixture week in view.
    for client in (page, second):
        client.clock.set_fixed_time("2026-12-05T12:00:00Z")
    decision("target", day=7, band="Early", counts={"Registered nurse":1})
    decision("target", day=9, band="Daily", counts={"Chef":1, "Registered nurse":1})
    decision("target", day=12, band="Daily", counts={"Chef":0, "Registered nurse":0})
    people = request(page, "rota")["people"]
    for role, day in [("Chef",9), ("Registered nurse",9), ("Registered nurse",10), ("Chef",12)]:
        person = next(p["id"] for p in people if p["role"] == role)
        request(page, "shift", dict(person=person, day=day, kind="Custom", parts=[[600,780]]))

    def section(view, name):
        return view.locator(".cover-scroll tbody").filter(has=view.get_by_role("rowheader", name=name, exact=True))
    decision("overviewRoles", rolesByBand={band:["Support worker","Registered nurse","Chef"]
             for band in ["Early","Late","Night","Daily"]})
    navigate(second, "/overview?week=1")
    for band in ["Early","Late","Night","Daily cover"]:
        expect(section(other,band).locator('th[scope="row"]')).to_have_text(["Chef","Registered Nurse","Support Worker"])
    section(other,"Daily cover").locator('[data-cover-index="2"]').click()
    expect(other.locator("#drawer .cover-detail h3")).to_have_text(["Chef","Registered Nurse","Support Worker"])
    expect(other.locator(".cover-detail").filter(has_text="Support Worker")).to_contain_text("0 · No target")
    act(other,"close")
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
    expect(other.get_by_role("checkbox", name="Show other staffed roles")).to_have_count(0)
    for band, labels in [("Early",["Chef"]), ("Late",["Registered Nurse"]), ("Night",[]), ("Daily cover",["Chef"])]:
        expect(section(other,band).locator('th[scope="row"]')).to_have_text(labels)
    early = other.locator('[data-cover-band="Early"][data-cover-index="0"]')
    expect(early).to_contain_text("Short")
    early.click()
    expect(other.locator("#drawer")).to_contain_text("Shortfall in a role outside your selection")
    act(other,"close")

    group = section(other,"Daily cover")
    daily = group.locator(".cover-band")
    expect(daily.locator("td")).to_have_text(["No target", "No target", "Met", "Short",
                                              "Short", "No target", "No target"])
    chef = group.get_by_role("row").filter(has=other.get_by_role("rowheader",name="Chef",exact=True))
    expect(chef.locator("td").nth(2)).to_have_text("1 / 1")
    expect(chef.locator("td").nth(3)).to_have_text("↓ 0 / 1")
    expect(chef.locator("td").nth(5)).to_have_text("1")
    daily.locator('[data-cover-index="2"]').click()
    expect(other.locator(".cover-detail").filter(has_text="Registered Nurse")).to_contain_text("Target met in a role outside your selection")
    act(other,"close")
    daily.locator('[data-cover-index="5"]').click()
    expect(other.locator(".cover-detail").filter(has_text="Chef")).to_contain_text("1 · No target")
    act(other,"close")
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
    navigate(page, "/settings?week=1")
    act(manager, "rules")
    manager.locator("#targetBand").select_option("Night")
    for date, eligible in [("2026-12-09","Registered nurse"), ("2026-12-10","Senior support")]:
        manager.locator("#targetDay").fill(date)
        manager.locator("#femaleMinimum").fill("2")
        for box in manager.locator('[name="femaleRoles"]').all():
            box.set_checked(box.get_attribute("value") == eligible)
        act(manager,"commitDecision")
        expect(manager.locator('[data-action="commitDecision"]')).to_be_enabled()
        expect(manager.locator("#toast")).to_have_text("Shift Staffing Targets saved")
        assert request(page,"rota")["ledger"]["targets"][-1]["female"] == {"minimum":2,"roles":[eligible]}
    navigate(second, "/overview?week=1")
    section(other,"Night").locator('[data-cover-index="2"]').click()
    rows = other.locator("#drawer .cover-detail").filter(has=other.get_by_role("heading",name="Female staff")).locator("p")
    expect(rows).to_have_count(2)
    for row, label, times in [(rows.nth(0),"Registered Nurse","20:30–Thu 10 Dec 00:00"),
                              (rows.nth(1),"Senior Support Worker","00:00–08:00")]:
        expect(row).to_contain_text(times)
        expect(row).to_contain_text("Counting roles: "+label)
        expect(row).to_contain_text("0 / 2")
    # Earlier role targets still carry through later female-only and unrelated role edits.
    navigate(page, "/settings?week=1")
    act(manager,"rules")
    manager.locator("#targetBand").select_option("Night")
    manager.locator("#targetDay").fill("2026-12-11")
    manager.get_by_role("spinbutton",name="Chef",exact=True).fill("3")
    act(manager,"commitDecision")
    expect(manager.locator("#toast")).to_have_text("Shift Staffing Targets saved")
    decision("target", day=7, band="Night", counts={"Registered nurse":2})
    navigate(second, "/overview?week=1")
    section(other,"Night").locator('[data-cover-index="4"]').click()
    expect(other.locator(".cover-detail").filter(has=other.get_by_role("heading",name="Registered Nurse"))).to_contain_text("0 / 2")
    print("PASS Night overview reflects the saved targets on each side of midnight",flush=True)
    print("PASS independent role selections, daily rows and targets, hidden shortages, shared settings and empty selections",flush=True)

    # Reproduce the previous downloadable fixture: a saved zero the day after a one-nurse target.
    role = "Registered nurse"
    decision("overviewRoles",rolesByBand={"Early":[role]})
    decision("target",day=28,band="Early",counts={role:1})
    decision("target",day=29,band="Early",counts={role:0})
    navigate(page,"/overview?week=4")
    early = section(manager,"Early")
    statuses = early.locator(".cover-band td button")
    expect(statuses).to_have_text(["Short"]+["No target"]*6)
    statuses.nth(0).click()
    manager.locator("#drawer").get_by_role("button",name="Edit Shift Staffing Targets").click()
    expect(manager.get_by_role("spinbutton",name="Registered Nurse",exact=True)).to_have_accessible_description(re.compile(r"From Tue,? 29 Dec 2026 · Off \(0\)"))
    act(manager,"close")
    statuses.nth(1).click()
    manager.locator("#drawer").get_by_role("button",name="Edit Shift Staffing Targets").click()
    expect(manager.locator("#targetDay")).to_have_value("2026-12-29")
    expect(manager.locator("#targetBand")).to_have_value("Early")
    manager.get_by_role("spinbutton",name="Registered Nurse",exact=True).fill("1")
    act(manager,"commitDecision")
    expect(manager.locator("#toast")).to_have_text("Shift Staffing Targets saved")
    act(manager,"close")
    expect(statuses).to_have_text(["Short"]*7)
    manager.locator('.tab[data-action="rota"]').click()
    for day in [30,32]:
        manager.locator(f'[data-new="MH001,{day}"]').click()
        manager.locator('[data-quick="Early"]').click()
        expect(manager.locator("#drawer")).to_be_hidden()
    manager.locator('.tab[data-action="overview"]').click()
    expect(statuses).to_have_text(["Short","Short","Met","Short","Met","Short","Short"])
    expect(early.locator("td.cover-met")).to_have_count(2)
    expect(early.locator("td.cover-short")).to_have_count(5)
    manager.locator('.tab[data-action="checks"]').click()
    gaps = manager.locator(".issue-card").filter(has_text="Registered Nurse needed").filter(has_text="Early")
    expect(gaps).to_have_count(5)
    for date in ["Mon 28 Dec","Tue 29 Dec","Thu 31 Dec","Sat 2 Jan","Sun 3 Jan"]:
        expect(gaps.filter(has_text=date)).to_contain_text("0 of 1")
    print("PASS all seven weekday statuses, dated zero correction, planner allocations and matching staffing gaps",flush=True)
    request(second,"shift",dict(person="MH002",day=34,kind="Early",parts=[[450,870]]))
    manager.locator('.tab[data-action="overview"]').click()
    expect(statuses).to_have_text(["Short","Short","Met","Short","Met","Short","Met"])
    manager.locator('.tab[data-action="checks"]').click()
    expect(gaps).to_have_count(4)
    print("PASS another manager's Sunday allocation appears on tab entry without a page reload",flush=True)
    page.route("**/api/rota",lambda route: route.abort())
    manager.locator('.tab[data-action="overview"]').click()
    expect(manager.get_by_role("status").filter(has_text="last loaded staffing figures")).to_be_visible()
    expect(statuses.last).to_be_enabled()
    page.unroute("**/api/rota")
    manager.locator('.tab[data-action="overview"]').click()
    expect(manager.get_by_text("Showing the last loaded staffing figures.",exact=False)).to_have_count(0)
    expect(statuses.last).to_have_text("Met")
    for day in [28,29,31,33]:
        request(second,"shift",dict(person="MH002",day=day,kind="Early",parts=[[450,870]]))
    manager.locator('.tab[data-action="checks"]').click()
    expect(gaps).to_have_count(0)
    manager.locator('.tab[data-action="overview"]').click()
    expect(statuses).to_have_text(["Met"]*7)
    expect(early.locator("td.cover-met")).to_have_text(["1 / 1"]*7)


if __name__ == "__main__":
    with sync_playwright() as pw, launch_browser(pw.chromium) as browser, disposable_server() as (url, password):
        with_accounts(browser, url, password, run)
