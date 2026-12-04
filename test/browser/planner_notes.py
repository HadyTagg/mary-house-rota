"""Exercise manager-only absence reasons alongside published notes on the same shift."""
from playwright.sync_api import expect, sync_playwright
from findings import act, commit, disposable_server, launch_browser
from review13 import next_future_week, with_accounts


def card_geometry(chip):
    return chip.evaluate("""chip => {
        const box=chip.getBoundingClientRect();
        const lines=[...chip.querySelectorAll('.shiftline,.time,.card-indicators,summary')]
            .map(line=>{
                const r=line.getBoundingClientRect();
                return [line.innerText,r.x-box.x,r.y-box.y,r.width,r.height];
            });
        return [box.width,box.height,chip.closest('tr').offsetHeight,lines];
    }""")


def read_note(view, text):
    indicator=view.get_by_role("button",name="View note",exact=True)
    card=indicator.locator("..").locator(":scope > .chip")
    before=card_geometry(card)
    indicator.focus()
    indicator.press("Enter")
    popover=view.get_by_role("dialog",name="Note",exact=True)
    expect(popover).to_be_visible()
    expect(popover.locator("p")).to_have_text(text)
    assert popover.locator("p").evaluate("p => p.textContent") == text
    assert popover.evaluate("""p => {
        const b=p.getBoundingClientRect();
        return b.left>=0 && b.right<=innerWidth && b.top>=0 && b.bottom<=innerHeight;
    }""")
    assert card_geometry(card) == before
    popover.get_by_role("button",name="Close note").press("Escape")
    expect(popover).to_have_count(0)
    expect(indicator).to_be_focused()
    indicator.click()
    view.get_by_role("button",name="Close note",exact=True).click()
    expect(popover).to_have_count(0)
    assert card_geometry(card) == before
    return before


def run(page, manager, signer, other, reader, staff, navigate, request, decision):
    week = next_future_week()
    person, day = "MH001", week * 7 + 6
    shared = "Bring the <handover> folder\nto reception."
    private = "Private fictional absence reason"
    navigate(page, f"/manager?week={week}")
    status = manager.locator(".rota-status")
    expect(status).to_have_text("Working rota")
    manager.locator(f'[data-new="{person},{day}"]').click()
    act(manager, "quickDetails")
    manager.get_by_label("Note (optional)",exact=True).fill(shared)
    manager.locator("#kind").select_option("Night")
    expect(manager.locator("#shiftNote")).to_have_value(shared)
    act(manager, "save")
    expect(manager.locator("#drawer")).to_be_hidden()
    expect(status).to_have_text("Unpublished changes")
    act(manager, "next")
    expect(status).to_have_text("Working rota")
    act(manager, "prev")
    expect(status).to_have_text("Unpublished changes")
    state = request(page, "rota")
    shift = next(s for s in state["shifts"] if s["person"] == person and s["day"] == day)
    edit = manager.locator(f'[data-edit="{shift["id"]}"]').first
    read_note(manager, shared)

    edit.click()
    expect(manager.get_by_role("button", name="Record partial sickness", exact=True)).to_have_count(0)
    manager.get_by_role("button", name="Record sickness", exact=True).click()
    expect(manager.locator("#sickMode")).to_have_value("whole")
    manager.locator("#absenceReason").fill(private)
    commit(manager)
    decision("publish", week=week, reason="Issue test week")
    navigate(reader, f"/planner?week={week}")
    noted_staff = read_note(staff, shared)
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
    expect(status).to_have_text("Working rota")
    expect(manager.locator("#absenceReason")).to_have_value(private)
    manager.locator("#absenceReason").fill("Updated private reason")
    commit(manager)
    edit.click()
    manager.get_by_role("button", name="Amend sickness").click()
    expect(manager.locator("#absenceReason")).to_have_value("Updated private reason")
    manager.locator("#absenceReason").fill("")
    commit(manager)
    expect(status).to_have_text("Working rota")
    assert "absenceReason" not in request(page,"rota")["ledger"]["bookings"][-1]

    noted_manager = read_note(manager, shared)
    edit.click()
    manager.get_by_role("button", name="Edit note",exact=True).click()
    manager.locator("#shiftNote").fill("")
    commit(manager)
    expect(manager.get_by_role("button",name="View note",exact=True)).to_have_count(0)
    manager_chip=edit.locator("xpath=ancestor-or-self::*[contains(concat(' ',normalize-space(@class),' '),' chip ')][1]")
    assert card_geometry(manager_chip) == noted_manager
    assert issued == request(reader, path)
    expect(status).to_have_text("Unpublished changes")
    act(manager, "publish")
    manager.locator("#pubReason").fill("Publish note removal")
    commit(manager)
    expect(status).to_have_text("Working rota")
    navigate(reader, f"/planner?week={week}")
    expect(staff.locator(".personrow").first).to_be_visible()
    expect(staff.get_by_role("button",name="View note",exact=True)).to_have_count(0)
    name=next(p["name"] for p in state["people"] if p["id"]==person)
    assert card_geometry(staff.locator(".personrow").filter(has_text=name).locator("td").nth(6).locator(".chip")) == noted_staff
    assert "shiftNote" not in str(request(reader,path))


    # A plain shift keeps its original face even in the compact fullscreen layout.
    simple=request(page,"shift",dict(person=person,day=week*7+2,kind="Early",parts=[[450,870]]))
    decision("publish", week=week, reason="Publish Wednesday shift")
    manager_edit=manager.locator(f'[data-edit="{simple["id"]}"]').first
    staff_chip=staff.locator(".personrow").filter(has_text=name).locator("td").nth(2).locator(".chip")
    def fullscreen(client,view,route):
        navigate(client, f"/{route}?week={week}")
        view.locator('[data-planner-screen="enter"]').click()
        expect(view.locator("html")).to_have_class("planner-fullscreen")
    fullscreen(page,manager,"manager")
    plain_manager=card_geometry(manager_edit.locator(".."))
    fullscreen(reader,staff,"planner")
    plain_staff=card_geometry(staff_chip)
    manager_edit.click()
    manager.get_by_role("button",name="Add note",exact=True).click()
    manager.get_by_label("Note (optional)",exact=True).fill(shared)
    commit(manager)
    assert read_note(manager,shared) == plain_manager
    expect(manager.locator("html")).to_have_class("planner-fullscreen")
    decision("publish", week=week, reason="Share Wednesday note")
    fullscreen(reader,staff,"planner")
    assert read_note(staff,shared) == plain_staff
    expect(staff.locator("html")).to_have_class("planner-fullscreen")


if __name__ == "__main__":
    with sync_playwright() as pw, launch_browser(pw.chromium) as browser, disposable_server() as (url, password):
        with_accounts(browser, url, password, run)
