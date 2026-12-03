"""Record, publish and correct training sickness from a manager account."""
from playwright.sync_api import expect, sync_playwright
from findings import commit, disposable_server, launch_browser, tab
from review13 import next_future_week, with_accounts


def run(page, view, second, other, reader, staff, navigate, request, decision):
    week = next_future_week()
    person, day = "MH001", week*7
    request(page, "shift", dict(person=person, day=day, kind="Custom", parts=[[480,960]]))
    session = decision("session", title="Fictional workshop", day=day, mode="timed",
                       start=600, end=720, people=[person], context="auto")["session"]

    def form(sid):
        navigate(page, f"/manager?week={week}")
        tab(view, "training")
        view.locator(f'[data-session="{sid}"]').first.click()
        view.locator(f'[data-attend="{sid},{person}"]').click()

    form(session)
    view.locator("#attMode").select_option(label="Sick for whole session")
    expect(view.locator("#sickTrainingStart")).to_be_hidden()
    expect(view.get_by_label("Paid hours override",exact=False)).to_have_count(0)
    expect(view.locator("#attendanceSummary")).to_have_text("2 h of sick leave for this session, including 2 h moved from care.")
    view.locator("#absenceReason").fill("Private fictional explanation")
    commit(view)
    expect(view.locator("#content")).to_contain_text("Absent – sick")
    form(session)
    expect(view.locator("#attMode")).to_have_value("sick")
    expect(view.locator("#absenceReason")).to_have_value("Private fictional explanation")
    decision("publish",week=week,reason="Publish test week")
    issued = request(reader, f"planner?week={week}&layout=compact")
    assert "Private fictional explanation" not in str(issued) and "sick" not in str(issued).lower()
    assert "08:00–10:00 / 12:00–16:00" in str(issued)

    form(session)
    view.locator("#attMode").select_option("leftSick")
    view.locator("#attStart").fill("10:15")
    view.locator("#attEnd").fill("11:00")
    expect(view.locator("#attMode")).to_have_value("leftSick")
    expect(view.locator("#attendanceSummary")).to_contain_text("0.75 h paid training · 1 h of sick leave")
    expect(view.locator("#attendanceSummary")).to_contain_text("Unpaid 10:00–10:15")
    commit(view)
    form(session)
    expect(view.locator("#attStart")).to_have_value("10:15")
    expect(view.locator("#attMode")).to_have_value("leftSick")
    expect(view.locator("#absenceReason")).to_have_value("Private fictional explanation")
    view.locator("#attMode").select_option("missed")
    expect(view.locator("#attendanceSummary")).to_contain_text("11:00–12:00")
    commit(view)
    form(session)
    expect(view.locator("#attMode")).to_have_value("missed")
    view.locator("#attMode").select_option("absent")
    commit(view)
    assert request(reader, f"planner?week={week}&layout=compact") == issued
    assert "sickInterval" not in request(page,"rota")["ledger"]["attendance"][session+"-"+person]

    direct = decision("session", title="Independent learning", day=day+1, mode="direct", credit=90,
                      people=[person])["session"]
    form(direct)
    view.locator("#attMode").select_option("sick")
    expect(view.locator("#sickTrainingStart")).to_be_visible()
    view.locator("#sickTrainingStart").fill("09:00")
    expect(view.locator("#attendanceSummary")).to_have_text("1.5 h of sick leave for this session.")
    commit(view)
    form(direct)
    expect(view.locator("#sickTrainingStart")).to_have_value("09:00")
    decision("publish",week=week,reason="Republish test week")
    staff_data = request(reader, f"planner?week={week}")
    assert {"kind":"Unavailable", "time":"09:00–10:30"} in [
        e for group in staff_data["groups"] for row in group["staff"] for e in row["days"][1]]
    assert "Independent learning" not in str(staff_data)

    # A mixed, standalone course takes one slot in each planner.
    form(direct)
    view.locator("#attMode").select_option("leftSick")
    view.locator("#sickTrainingStart").fill("09:00")
    view.locator("#attStart").fill("09:15")
    view.locator("#attEnd").fill("09:45")
    view.locator("#absenceReason").fill("Private fictional explanation")
    commit(view)
    tab(view, "rota")
    decision("publish",week=week,reason="Publish mixed attendance")
    navigate(reader,f"/planner?week={week}")
    for workspace, labels in [(view,["Late arrival · unpaid","Attended","Left sick"]),
                              (staff,["Unavailable","Attended","Unavailable"])]:
        card=workspace.locator(".attendance-card").filter(has_text="Independent learning")
        expect(card).to_have_count(1)
        expect(card.locator("xpath=ancestor::td[1]").locator(".chip")).to_have_count(1)
        summary=card.locator("summary")
        expect(summary).to_contain_text("Attended 09:15–09:45")
        expect(card.locator(".attendance-breakdown")).to_be_hidden()
        summary.focus()
        summary.press("Enter")
        expect(card.locator(".attendance-segment > span:first-child")).to_have_text(labels)
        expect(card.locator(".segment-time")).to_have_text(["09:00–09:15","09:15–09:45","09:45–10:30"])
        expect(card).not_to_contain_text("Private fictional explanation")
        if workspace is view:
            card.get_by_role("button",name="View session").click()
            expect(view.locator("#drawer")).to_contain_text("Independent learning")
        else:
            expect(card.get_by_role("button",name="View session")).to_have_count(0)
            summary.press("Space")
            expect(card.locator(".attendance-breakdown")).to_be_hidden()


if __name__ == "__main__":
    with sync_playwright() as pw, launch_browser(pw.chromium) as browser, disposable_server() as (url,password):
        with_accounts(browser,url,password,run)
