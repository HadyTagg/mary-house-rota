"""Book named and unnamed agency cover through Staffing checks and the planner on either backend."""
from playwright.sync_api import expect, sync_playwright

from findings import act, commit, disposable_server, launch_browser, tab
from review13 import iso, next_future_week, with_accounts


def run(page, manager, signer, other, reader, staff, navigate, request, decision):
    week = next_future_week()
    day = week * 7
    role = "Registered nurse"
    decision("agencyProfile", action="save", name="Demo Nursing Agency")
    def add_worker(agency, name):
        directory=request(page,"rota")["ledger"]["agencyDirectory"]
        agency_id=next(a["id"] for a in directory["agencies"] if a["name"]==agency)
        decision("agencyWorkerProfile",action="save",agencyId=agency_id,name=name)
    add_worker("Demo Nursing Agency","Casey Field")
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
    picker = manager.get_by_role("dialog", name="Choose an agency worker")
    manager.locator("#agencyReturning").click()
    picker.get_by_role("button",name="Casey Field").click()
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
    manager.locator("#agencyProvider").select_option(label="Demo Nursing Agency")
    manager.locator("#agencyReturning").click()
    search = picker.get_by_role("searchbox")
    search.fill("field")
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
    female_issue.get_by_role("button",name="Cover details").click()
    expect(female_issue.locator(".cover-breakdown")).to_contain_text("Counting roles: Registered Nurse")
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

    # Only the selected provider's workers are available, including distinct namesakes.
    for agency_name in ["Valley Care", "Éden Care"]:
        decision("agencyProfile", action="save", name=agency_name)
    for agency_name, name in [("Valley Care","Amy Wright"),("Valley Care","Zoe Adams"),
                             ("Éden Care","Casey Field"),("Éden Care","Casey Field")]:
        add_worker(agency_name,name)
    navigate(page,f"/manager?week={week}")
    act(manager,"add"); act(manager,"quickAgency")
    provider=manager.locator("#agencyProvider")
    worker=manager.locator("#agencyReturning")
    provider.select_option(label="Éden Care")
    worker.click()
    expect(picker.get_by_role("heading",level=3)).to_have_text(["Éden Care"])
    search.fill("field")
    namesakes=picker.get_by_role("region",name="Éden Care").get_by_role("button")
    expect(namesakes).to_have_count(2)
    assert len(set(namesakes.all_text_contents())) == 2
    search.fill("unmatched")
    expect(picker.get_by_role("status")).to_have_text("No matching agency workers.")
    search.press("Escape")
    expect(worker).to_have_value("")
    provider.select_option(label="Valley Care")
    worker.click()
    valley=picker.get_by_role("region",name="Valley Care")
    expect(valley.get_by_role("button")).to_have_text(["Zoe Adams","Amy Wright"])
    expect(picker.get_by_role("heading",level=3)).to_have_text(["Valley Care"])
    search.fill("wright")
    search.press("Enter")
    expect(manager.locator("#agencyProvider option:checked")).to_have_text("Valley Care")
    manager.locator("#agencyRole").select_option(role)
    commit(manager)
    saved = request(page,"rota")["ledger"]["agencyBookings"]
    directory=request(page,"rota")["ledger"]["agencyDirectory"]
    assert saved[-1]["workerId"] == next(w["id"] for w in directory["workers"] if w["name"]=="Amy Wright")
    # Reopening a booking selects its original worker and agency.
    manager.locator("#content [data-agencyedit]").filter(has_text="Amy Wright").first.click()
    worker.click()
    expect(valley.locator('[aria-current="true"]')).to_have_text("Amy Wright")

    # The same worker can return with a different agency. Daily cover still belongs
    # to Thursday when the only attended part of that night's booking is on Friday.
    thursday=day+3
    new_provider=next(a for a in directory["agencies"] if a["name"]=="Éden Care")
    worker_id=saved[-1]["workerId"]
    decision("agencyWorkerProfile", action="save", id=worker_id, name="Amy West", agencyId=new_provider["id"])
    decision("target", day=thursday, band="Daily", counts={role:2})
    decision("target", day=thursday, band="Night", counts={role:2})
    revision=request(page,"rota")["ledger"]["rev"]
    request(page,"decision",dict(type="agencyBooking",rev=revision,day=thursday,role=role,kind="Night",
            parts=[[1230,480]],status="Attended",agency=new_provider["name"],agencyId=new_provider["id"],
            workerId=worker_id,intervals=[[(thursday+1)*1440+60,(thursday+1)*1440+120]]))
    navigate(page,f"/checks?week={week}")
    for label,period in [("Thursday","Daily cover"),("Friday","01:00–02:00")]:
        group=manager.locator(".checks-day").filter(has=manager.get_by_role("heading",name=label,exact=False))
        card=group.locator(".issue-card").filter(has_text=period).filter(has_text="Registered Nurse")
        expect(card.locator(".gap-short")).to_have_text("1 short")
        card.get_by_role("button",name="Cover details").click()
        expect(card.locator(".cover-breakdown")).to_contain_text("Agency · Amy West (Éden Care)")
        expect(card.locator(".cover-breakdown")).not_to_contain_text("Valley Care")

    # An incomplete booking can be corrected or discarded even if native
    # confirmation prompts are suppressed by the browser hosting the planner.
    navigate(page, f"/manager?week={week}")
    drawer = manager.locator("#drawer")
    discard = manager.get_by_role("dialog", name="Discard unsaved booking changes?")
    provider = manager.locator("#agencyProvider")
    booked_role = manager.locator("#agencyRole")
    before = request(page, "rota")["ledger"]["agencyBookings"]

    act(manager, "add"); act(manager, "quickAgency")
    act(manager, "commitDecision")
    expect(provider).to_be_focused()
    act(manager, "close")
    expect(drawer).to_be_hidden()

    act(manager, "add"); act(manager, "quickAgency")
    provider.select_option(label="Valley Care")
    manager.locator("#agencyStart0").fill("09:15")
    act(manager, "commitDecision")
    expect(booked_role).to_be_focused()
    drawer.get_by_role("button", name="Cancel", exact=True).click()
    discard.get_by_role("button", name="Keep editing").click()
    expect(manager.locator("#agencyStart0")).to_have_value("09:15")
    expect(provider.locator("option:checked")).to_have_text("Valley Care")
    drawer.get_by_role("button", name="Close panel").click()
    discard.get_by_role("button", name="Keep editing").press("Escape")
    expect(discard).to_be_hidden()
    drawer.get_by_role("button", name="Close panel").press("Escape")
    discard.get_by_role("button", name="Discard changes").click()
    expect(drawer).to_be_hidden()
    assert request(page, "rota")["ledger"]["agencyBookings"] == before

    act(manager, "add"); act(manager, "quickAgency")
    provider.select_option(label="Valley Care")
    act(manager, "commitDecision")
    expect(booked_role).to_be_focused()
    booked_role.select_option(role)
    commit(manager)
    after = request(page, "rota")["ledger"]["agencyBookings"]
    assert len(after) == len(before)+1 and after[-1]["role"] == role


if __name__ == "__main__":
    with sync_playwright() as pw, launch_browser(pw.chromium) as browser, disposable_server() as (url, password):
        with_accounts(browser, url, password, run)
