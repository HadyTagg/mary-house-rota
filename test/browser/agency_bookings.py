"""Book named and unnamed agency cover through Staffing checks and the planner on either backend."""
from playwright.sync_api import expect, sync_playwright

from findings import act, commit, disposable_server, launch_browser, tab
from review13 import iso, next_future_week, with_accounts


def run(page, manager, signer, other, reader, staff, navigate, request, decision):
    week = next_future_week()
    day = week * 7
    role = "Registered nurse"
    decision("agencyProfile", action="save", name="Demo Nursing Agency")
    decision("target", day=day, band="Late", counts={role: 1})
    navigate(page, f"/manager?week={week}")
    expect(manager.locator(".scroller [data-gap]")).to_have_count(0)
    manager.locator('.metric[data-action="checks"]').click()
    monday = manager.locator("#content .issue-card").filter(has_text="Mon ")
    late = monday.filter(has_text="Late")
    gap = late.locator("[data-gap]")
    gap.click()
    manager.get_by_role("button", name="Book agency cover").click()
    expect(manager.locator("#agencyRole")).to_have_value(role)
    expect(manager.locator("#agencyDay")).to_have_value(iso(day))
    expect(manager.locator("#agencyKind")).to_have_value("Late")
    manager.locator("select#agencyProvider").select_option(label="Demo Nursing Agency")
    commit(manager)
    expect(gap).to_have_text("Review agency request")
    gap.click()
    expect(manager.locator("#agencyProvider option:checked")).to_have_text("Demo Nursing Agency")
    manager.get_by_role("button", name="Book another agency worker").click()
    expect(manager.locator("#agencyProvider")).to_have_value("")
    expect(manager.locator("#agencyRole")).to_have_value(role)
    act(manager, "close")
    gap.click()
    manager.locator("#agencyStatus").select_option("Confirmed")
    manager.locator("#agencyStart0").fill("16:00")
    commit(manager)
    expect(late).to_contain_text("14:00–16:00")
    tab(manager,"rota")
    agency = manager.locator("#content [data-agencyedit]")
    cover_row = manager.get_by_role("rowheader", name="Agency cover", exact=True).locator("..")
    expect(cover_row.locator("xpath=preceding-sibling::tr[1]")).to_have_class("personrow")
    expect(cover_row.locator("xpath=following-sibling::tr[1][not(@class='role-row')]")).to_have_count(0)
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
    expect(person.locator("xpath=preceding-sibling::tr[1]")).to_have_class("personrow")
    expect(person.locator("xpath=following-sibling::tr[1][not(@class='role-row')]")).to_have_count(0)
    navigate(page, f"/manager?week={week}")
    agency.click()
    manager.locator("#agencyStatus").select_option("Attended")
    manager.locator("#agencyFrom0").fill("16:30")
    manager.locator("#agencyTo0").fill("20:00")
    commit(manager)
    tab(manager,"checks")
    expect(late.filter(has_text="14:00–16:30")).to_have_count(1)
    expect(late.filter(has_text="20:00–21:00")).to_have_count(1)
    navigate(page, f"/payroll?week={week}")
    expect(manager.get_by_text("Agency hours · 3.5 h attended")).to_be_visible()
    navigate(page, f"/manager?week={week}")
    agency.click()
    manager.locator("#agencyStatus").select_option("No-show")
    commit(manager)
    tab(manager,"checks")
    expect(late).to_contain_text("14:00–21:00")
    tab(manager,"rota")
    act(manager, "add")
    act(manager, "quickAgency")
    manager.locator("#agencyRole").select_option("Chef")
    manager.locator("#agencyKind").select_option("Split")
    manager.locator("#agencyReturning").click()
    picker = manager.get_by_role("dialog",name="Choose an agency worker")
    search = picker.get_by_role("searchbox")
    search.fill("nursing field")
    search.press("Enter")
    expect(manager.locator("#agencyProvider option:checked")).to_have_text("Demo Nursing Agency")
    manager.locator("#agencyStatus").select_option("Confirmed")
    commit(manager)
    expect(manager.locator("#content [data-agencyedit]")).to_have_count(2)
    assert len(request(page, "rota")["people"]) == 50

    decision("target", day=day, band="Early", counts={}, female={"minimum": 1, "roles": [role]})
    navigate(page, f"/checks?week={week}")
    female_issue = monday.filter(has_text="Female staff needed")
    female_gap = female_issue.locator("[data-gap]")
    female_gap.click()
    manager.get_by_role("button", name="Book agency cover").click()
    manager.locator("select#agencyProvider").select_option(label="Demo Nursing Agency")
    expect(manager.locator("#agencyFemale")).to_be_checked()
    commit(manager)
    expect(female_gap).to_have_text("Review agency request")
    female_gap.click()
    manager.locator("#agencyStatus").select_option("Confirmed")
    expect(manager.locator("#agencyFemale")).not_to_be_checked()
    manager.locator("#agencyFemale").check()
    commit(manager)
    expect(female_issue).to_have_count(0)
    tab(manager,"rota")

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
    tab(manager,"checks")
    expect(female_issue).to_be_visible()
    navigate(page, f"/manager?week={week}")
    expect(confirmed).to_have_count(0)
    expect(manager.get_by_role("rowheader",name="Open cover")).to_have_count(0)
    assert len(request(page, "rota")["ledger"]["agencyBookings"]) == 2

    # Covering through another agency preserves the worker’s home agency.
    # Distinct workers with the same name remain individually selectable.
    history = request(page, "rota")["ledger"]["agencyBookings"]
    casey = history[0]["workerId"]
    for agency_name in ["Valley Care", "Éden Care"]:
        decision("agencyProfile", action="save", name=agency_name)
    for agency_name, name, identity in [
        ("Valley Care","Amy Wright",{}),
        ("Valley Care","Zoe Adams",{}),
        ("Éden Care","Casey Field",{"workerId":casey}),
        ("éden CARE","Casey Field",{"workerId":casey}),
        ("Éden Care","Casey Field",{"newWorker":True}),
        ("Éden Care","Casey Field",{"newWorker":True}),
    ]:
        revision = request(page,"rota")["ledger"]["rev"]
        request(page,"decision",dict(type="agencyBooking",rev=revision,agency=agency_name,name=name,
                day=day+1,kind="Late",parts=[[840,1260]],role=role,status="Requested",**identity))
    navigate(page,f"/manager?week={week}")
    act(manager,"add"); act(manager,"quickAgency")
    worker = manager.locator("#agencyReturning")
    worker.click()
    expect(picker.get_by_role("heading",level=3)).to_have_text(["Demo Nursing Agency","Éden Care","Valley Care"])
    expect(picker.get_by_role("region",name="Demo Nursing Agency").get_by_role("button")).to_have_text("Casey Field")
    valley = picker.get_by_role("region",name="Valley Care")
    expect(valley.get_by_role("button")).to_have_text(["Zoe Adams","Amy Wright"])
    search.fill("eden FIELD")
    namesakes = picker.get_by_role("region",name="Éden Care").get_by_role("button")
    expect(namesakes).to_have_count(2)
    assert len(set(namesakes.all_text_contents())) == 2
    search.fill("unmatched")
    expect(picker.get_by_role("status")).to_have_text("No matching agency workers.")
    search.press("Escape")
    expect(worker).to_have_value("")
    worker.click()
    search.fill("wright")
    search.press("Enter")
    expect(manager.locator("#agencyProvider option:checked")).to_have_text("Valley Care")
    manager.locator("#agencyRole").select_option(role)
    commit(manager)
    saved = request(page,"rota")["ledger"]["agencyBookings"]
    assert saved[-1]["workerId"] == next(b["workerId"] for b in saved if b["name"]=="Amy Wright")
    # Reopening a booking selects its original worker and agency.
    manager.locator("#content [data-agencyedit]").filter(has_text="Amy Wright").first.click()
    worker.click()
    expect(valley.locator('[aria-current="true"]')).to_have_text("Amy Wright")


if __name__ == "__main__":
    with sync_playwright() as pw, launch_browser(pw.chromium) as browser, disposable_server() as (url, password):
        with_accounts(browser, url, password, run)
