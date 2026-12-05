"""Manage agency contacts, transfer workers, and maintain historic bookings on either backend."""
from playwright.sync_api import expect, sync_playwright

from findings import act, commit, disposable_server, launch_browser
from review13 import next_future_week, with_accounts


def run(page, manager, signer, other, reader, staff, navigate, request, decision):
    week = next_future_week()
    directory = lambda: request(page, "rota")["ledger"]["agencyDirectory"]

    def group(name):
        return manager.locator(".agency-directory-group").filter(has=manager.get_by_role("heading", name=name, exact=True))

    def directory_page():
        navigate(page, f"/staff?week={week}")
        manager.get_by_role("button", name="Agencies", exact=True).click()
        expect(manager.get_by_role("heading", name="Agencies", exact=True)).to_be_visible()

    def action(name):
        manager.get_by_role("button", name=name, exact=True).click()

    def confirm(name):
        action(name)
        expect(manager.locator("#drawer")).to_contain_text(name+"?")
        commit(manager)

    navigate(page, f"/manager?week={week}")
    act(manager, "add")
    act(manager, "quickAgency")
    expect(manager.locator("#drawer")).to_contain_text("No active agencies")
    expect(manager.locator("#drawer").get_by_role("button", name="Save booking")).to_have_count(0)
    manager.locator("#drawer").get_by_role("button", name="Agencies", exact=True).click()
    expect(manager.get_by_role("heading", name="Agencies", exact=True)).to_be_visible()
    first, second, name = "Fir Nursing", "Willow Cover", "Robin Grey"
    for agency in [first, second]:
        action("Add agency")
        manager.locator("#profileName").fill(agency)
        commit(manager)
    group(first).get_by_role("button", name="Edit agency").click()
    manager.locator("#profileEmail").fill("bookings@example.org")
    manager.locator("#profilePhone").fill("01632 960017")
    manager.locator("#profileNotes").fill("Private agency contact note")
    commit(manager)
    expect(group(first).get_by_role("link",name="01632 960017")).to_have_attribute("href","tel:01632960017")
    expect(group(first).get_by_role("link",name="bookings@example.org")).to_have_attribute("href","mailto:bookings@example.org")
    group(first).get_by_role("button", name="Add worker").click()
    manager.locator("#profileName").fill(name)
    manager.locator("#profileEmail").fill("robin@example.org")
    manager.locator("#profileNotes").fill("Private worker contact note")
    commit(manager)
    worker = next(w for w in directory()["workers"] if w["name"] == name)
    expect(group(first)).to_contain_text(name)
    navigate(page, f"/manager?week={week}")
    act(manager, "add")
    act(manager, "quickAgency")
    expect(manager.locator("#agencyProvider option")).to_have_text(["Choose an agency", first, second])
    provider=manager.locator("#agencyProvider")
    worker_select=manager.locator("#agencyReturning")
    expect(worker_select).to_be_disabled()
    provider.select_option(label=first)
    worker_select.click()
    picker = manager.get_by_role("dialog", name="Choose an agency worker")
    picker.get_by_role("searchbox").fill("Grey")
    picker.get_by_role("button", name=name, exact=True).click()
    provider.select_option(label=second)
    expect(worker_select).to_be_disabled()
    expect(worker_select.locator("option")).to_have_text(["Name pending"])
    expect(manager.locator("#agencyWorkerHint")).to_be_visible()
    manager.locator("#agencyRole").select_option("Registered nurse")
    commit(manager)
    pending = request(page,"rota")["ledger"]["agencyBookings"][-1]
    assert pending["agency"]==second and not pending["name"] and "workerId" not in pending
    manager.locator(f'[data-agencyedit="{pending["id"]}"]').click()
    provider.select_option(label=first)
    expect(worker_select).to_have_value("")
    worker_select.click()
    picker.get_by_role("button", name=name, exact=True).click()
    manager.locator("#agencyStatus").select_option("Confirmed")
    commit(manager)
    booked = request(page, "rota")["ledger"]["agencyBookings"][-1]
    assert booked["workerId"] == worker["id"]
    decision("publish", week=week, reason="Fictional directory test")
    issued = request(reader, f"planner?week={week}")
    assert name in str(issued) and "example.org" not in str(issued) and "Private " not in str(issued)
    request(reader, "rota", expected=403)

    directory_page()
    group(first).get_by_role("button", name="Edit worker").click()
    expect(manager.locator("#profileNotes")).to_have_value("Private worker contact note")
    manager.locator("#profileAgency").select_option(label=second)
    manager.locator("#profileName").fill("Robin West")
    commit(manager)
    expect(group(first)).not_to_contain_text("Robin")
    expect(group(second)).to_contain_text("Robin West")
    manager.locator("#agencySearch").fill("unmatched provider")
    expect(manager.get_by_role("status").filter(has_text="No matches")).to_be_visible()
    manager.locator("#agencySearch").fill("west willow")
    expect(group(first)).to_have_count(0)
    expect(group(second)).to_be_visible()
    manager.locator("#agencySearch").fill("")
    group(second).get_by_role("button", name="Edit worker").click()
    confirm("Archive worker")
    expect(group(second)).not_to_contain_text("Robin")
    manager.locator("#includeArchivedAgencies").check()
    group(second).get_by_role("button", name="Edit worker").click()
    confirm("Restore worker")
    group(second).get_by_role("button", name="Edit agency").click()
    confirm("Archive agency")
    manager.locator("#includeArchivedAgencies").uncheck()
    expect(manager.locator(".agency-directory-group").filter(has_text=second)).to_have_count(0)
    manager.locator("#includeArchivedAgencies").check()
    manager.locator(".agency-directory-group").filter(has_text=second).get_by_role("button", name="Edit agency").click()
    confirm("Restore agency")

    group(first).get_by_role("button", name="Edit agency").click()
    expect(manager.locator("#profileNotes")).to_have_value("Private agency contact note")
    action("Delete agency")
    expect(manager.get_by_role("complementary",name="Delete agency?")).to_contain_text("permanently deletes")
    commit(manager)
    navigate(page, f"/manager?week={week}")
    manager.locator(f'[data-agencyedit="{booked["id"]}"]').click()
    expect(manager.locator("#agencyReturning")).to_have_value("@booked")
    expect(manager.locator("#agencyProvider option:checked")).to_have_text(first+" · As booked")
    manager.locator("#agencyStatus").select_option("No-show")
    commit(manager)
    assert request(page, "rota")["ledger"]["agencyBookings"][-1] == {**booked, "status":"No-show"}
    assert request(reader, f"planner?week={week}")==issued
    directory_page()
    expect(group(first)).to_have_count(0)
    group(second).get_by_role("button", name="Edit worker").click()
    confirm("Delete worker")
    assert not any(w["id"]==worker["id"] for w in directory()["workers"])
    expect(group(second)).not_to_contain_text("Robin")
    manager.get_by_role("button", name="Staff directory", exact=True).click()
    expect(manager.get_by_role("heading", name="Staff directory", exact=True)).to_be_visible()
    print("PASS agency directory, staff privacy, worker transfer, archive/restore, deletion and historic booking correction", flush=True)


if __name__ == "__main__":
    with sync_playwright() as pw, launch_browser(pw.chromium) as browser, disposable_server() as (url, password):
        with_accounts(browser, url, password, run)
