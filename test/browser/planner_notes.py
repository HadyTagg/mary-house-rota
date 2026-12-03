"""Exercise manager-only absence reasons alongside published notes on the same shift."""
from playwright.sync_api import expect, sync_playwright
from findings import act, commit, disposable_server, launch_browser
from review13 import next_future_week, with_accounts


def run(page, manager, signer, other, reader, staff, navigate, request, decision):
    week = next_future_week()
    person, day = "MH001", week * 7 + 6
    shared = "Bring the <handover> folder\nto reception."
    private = "Private fictional absence reason"
    navigate(page, f"/manager?week={week}")
    manager.locator(f'[data-new="{person},{day}"]').click()
    act(manager, "quickDetails")
    manager.locator("#shiftNote").fill(shared)
    manager.locator("#kind").select_option("Night")
    expect(manager.locator("#shiftNote")).to_have_value(shared)
    act(manager, "save")
    expect(manager.locator("#drawer")).to_be_hidden()
    state = request(page, "rota")
    shift = next(s for s in state["shifts"] if s["person"] == person and s["day"] == day)
    edit = manager.locator(f'[data-edit="{shift["id"]}"]').first
    card = edit.locator("..")
    card.locator("summary").click()
    expect(card.locator(".planner-note")).to_contain_text(shared)

    edit.click()
    manager.get_by_role("button", name="Record sickness", exact=True).click()
    manager.locator("#absenceReason").fill(private)
    commit(manager)
    decision("publish", week=week, reason="Issue test week")
    navigate(reader, f"/planner?week={week}")
    note = staff.locator(".published-card").filter(has_text=shared)
    expect(note).to_have_count(1)
    note.locator("summary").click()
    expect(note.locator(".planner-note")).to_be_visible()
    path = f"planner?week={week}&layout=compact"
    issued = request(reader, path)
    entries = [entry for group in issued["groups"] for person in group["staff"] for day in person["days"] for entry in day]
    assert [e["shiftNote"] for e in entries if "shiftNote" in e] == [shared]
    assert private not in str(issued)
    request(reader, "rota", expected=403)
    request(reader, "decision", {"type":"shiftNote", "id":shift["id"], "shiftNote":"staff edit"}, expected=403)

    # Reopen after publishing so the manager has the latest revision.
    navigate(page, f"/manager?week={week}")
    edit.click()
    manager.get_by_role("button", name="Amend sickness").click()
    expect(manager.locator("#absenceReason")).to_have_value(private)
    manager.locator("#absenceReason").fill("Updated private reason")
    commit(manager)
    edit.click()
    manager.get_by_role("button", name="Amend sickness").click()
    expect(manager.locator("#absenceReason")).to_have_value("Updated private reason")
    manager.locator("#absenceReason").fill("")
    commit(manager)
    assert "absenceReason" not in request(page,"rota")["ledger"]["bookings"][-1]

    edit.click()
    manager.get_by_role("button", name="Edit shift note").click()
    manager.locator("#shiftNote").fill("")
    commit(manager)
    assert issued == request(reader, path)
    decision("publish", week=week, reason="Publish note removal")
    navigate(reader, f"/planner?week={week}")
    expect(staff.locator(".personrow").first).to_be_visible()
    expect(staff.locator(".planner-note")).to_have_count(0)
    assert "shiftNote" not in str(request(reader,path))


if __name__ == "__main__":
    with sync_playwright() as pw, launch_browser(pw.chromium) as browser, disposable_server() as (url, password):
        with_accounts(browser, url, password, run)
