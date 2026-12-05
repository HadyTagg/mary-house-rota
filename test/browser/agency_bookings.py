"""Book named and unnamed agency cover through the planner on either backend."""
from playwright.sync_api import expect, sync_playwright

from findings import act, commit, disposable_server, launch_browser
from review13 import iso, next_future_week, with_accounts


def run(page, manager, signer, other, reader, staff, navigate, request, decision):
    week = next_future_week()
    day = week * 7
    role = "Registered nurse"
    decision("target", day=day, band="Late", counts={role: 1})
    navigate(page, f"/manager?week={week}")
    cell = manager.locator(".gaprow").first.locator("td").first
    gap = cell.locator("[data-gap]")
    gap.click()
    manager.get_by_role("button", name="Book agency cover").click()
    expect(manager.locator("#agencyRole")).to_have_value(role)
    expect(manager.locator("#agencyDay")).to_have_value(iso(day))
    expect(manager.locator("#agencyKind")).to_have_value("Late")
    manager.locator("#agencyName").fill("Demo Nursing Agency")
    commit(manager)
    expect(gap).to_contain_text("Agency requested")
    gap.click()
    expect(manager.locator("#agencyName")).to_have_value("Demo Nursing Agency")
    manager.get_by_role("button", name="Book another agency worker").click()
    expect(manager.locator("#agencyName")).to_have_value("")
    expect(manager.locator("#agencyRole")).to_have_value(role)
    act(manager, "close")
    gap.click()
    manager.locator("#agencyStatus").select_option("Confirmed")
    manager.locator("#agencyStart0").fill("16:00")
    commit(manager)
    expect(gap).to_contain_text("14:00–16:00")
    agency = manager.locator("#content [data-agencyedit]")
    expect(agency).to_contain_text("Name pending")
    agency.click()
    manager.locator("#agencyWorker").fill("Casey Field")
    commit(manager)
    expect(agency).to_have_count(1)
    expect(agency).to_contain_text("Casey Field")
    decision("publish", week=week, reason="Remaining early gap")
    navigate(reader, f"/planner?week={week}")
    person = staff.locator(".personrow").filter(has_text="Agency · Casey Field")
    expect(person).to_contain_text("16:00–21:00")
    expect(person).not_to_contain_text("Demo Nursing Agency")
    navigate(page, f"/manager?week={week}")
    agency.click()
    manager.locator("#agencyStatus").select_option("Attended")
    manager.locator("#agencyFrom0").fill("16:30")
    manager.locator("#agencyTo0").fill("20:00")
    commit(manager)
    expect(cell).to_contain_text("14:00–16:30")
    expect(cell).to_contain_text("20:00–21:00")
    navigate(page, f"/payroll?week={week}")
    expect(manager.get_by_text("Agency hours · 3.5 h attended")).to_be_visible()
    navigate(page, f"/manager?week={week}")
    agency.click()
    manager.locator("#agencyStatus").select_option("No-show")
    commit(manager)
    expect(gap).to_contain_text("14:00–21:00")
    act(manager, "add")
    act(manager, "quickAgency")
    manager.locator("#agencyRole").select_option("Chef")
    manager.locator("#agencyKind").select_option("Split")
    manager.locator("#agencyReturning").select_option(label="Casey Field · Demo Nursing Agency")
    manager.locator("#agencyStatus").select_option("Confirmed")
    commit(manager)
    expect(manager.locator("#content [data-agencyedit]")).to_have_count(2)
    assert len(request(page, "rota")["people"]) == 50

    decision("target", day=day, band="Early", counts={}, female={"minimum": 1, "roles": [role]})
    navigate(page, f"/manager?week={week}")
    female_gap = manager.locator('.gaprow [data-gap]').filter(has_text="Female staff").first
    female_gap.click()
    manager.get_by_role("button", name="Book agency cover").click()
    manager.locator("#agencyName").fill("Demo Nursing Agency")
    expect(manager.locator("#agencyFemale")).to_be_checked()
    commit(manager)
    expect(female_gap).to_contain_text("Agency requested")
    female_gap.click()
    manager.locator("#agencyStatus").select_option("Confirmed")
    expect(manager.locator("#agencyFemale")).not_to_be_checked()
    manager.locator("#agencyFemale").check()
    commit(manager)
    first_day = manager.locator(".gaprow").filter(has_text="Female staff").first.locator("td").first
    expect(first_day.locator("[data-gap]")).to_have_count(0)

    confirmed = manager.locator("#content [data-agencyedit]").filter(has_text="Early")
    confirmed.click()
    manager.get_by_role("button", name="Delete booking", exact=True).click()
    expect(manager.locator("#drawer")).to_contain_text("Delete agency booking?")
    expect(manager.locator("#drawer")).to_contain_text("Demo Nursing Agency")
    manager.get_by_role("button", name="Keep booking").click()
    expect(manager.locator("#agencyStatus")).to_have_value("Confirmed")
    manager.get_by_role("button", name="Delete booking", exact=True).click()
    commit(manager)
    expect(confirmed).to_have_count(0)
    expect(first_day).to_contain_text("Female staff")
    navigate(page, f"/manager?week={week}")
    expect(confirmed).to_have_count(0)
    assert len(request(page, "rota")["ledger"]["agencyBookings"]) == 2


if __name__ == "__main__":
    with sync_playwright() as pw, launch_browser(pw.chromium) as browser, disposable_server() as (url, password):
        with_accounts(browser, url, password, run)
