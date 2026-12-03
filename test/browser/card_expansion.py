"""Read a corrected shift, its overlapping training and its issued staff view."""
from playwright.sync_api import expect, sync_playwright
from findings import disposable_server, launch_browser
from review13 import with_accounts, next_future_week


def run(page, manager, signer, other, reader, staff, navigate, request, decision):
    week = next_future_week()
    day, person = week*7, "MH001"
    shift = request(page, "shift", dict(person=person, day=day, kind="Custom", parts=[[480,960]]))
    decision("actual", id=shift["id"], category="Care worked", start=510, end=960,
             minutes=450, reason="Confirmed later start")
    session = decision("session", title="Moving and handling", day=day, mode="timed",
                       start=600, end=720, people=[person], context="auto")["session"]
    decision("attendance", session=session, person=person, attendanceMode="leftSick",
             attendStart=615, attendEnd=660, absenceReason="Private training reason")
    decision("booking", person=person, category="Sick leave", absenceReason="Private shift reason",
             rows=[dict(day=day, shift=shift["id"], start=840, end=960, departure=True)])
    decision("publish", week=week, reason="Check the issued timeline")
    navigate(page, f"/manager?week={week}")
    card=manager.locator(f'.scroller [data-edit="{shift["id"]}"]').locator("..")
    card.locator("summary").press("Enter")
    details=card.locator(".card-breakdown")
    expect(details).to_contain_text("08:00–16:00")
    expect(details.locator(".timeline-label")).to_have_text([
        "Late start","Available for cover","Unpaid absence during training","Training attended",
        "Sick leave during training","Available for cover","Sick leave"])
    expect(details.locator(".timeline-clock")).to_have_text([
        "08:00–08:30","08:30–10:00","10:00–10:15","10:15–11:00","11:00–12:00","12:00–14:00","14:00–16:00"])
    expect(details.locator(".timeline-description")).to_have_text("Moving and handling")
    navigate(reader, f"/planner?week={week}")
    public=staff.locator(".published-card").filter(has=staff.locator(".card-title",has_text="Custom"))
    public.locator("summary").press("Enter")
    expect(public.locator(".timeline-label")).to_have_text(["On duty","Unavailable","Training","Unavailable","On duty","Unavailable"])
    expect(public.locator(".card-breakdown")).not_to_contain_text("Sick")
    expect(public.locator(".card-breakdown")).not_to_contain_text("Unpaid")
    issued=str(request(reader,f"planner?week={week}&layout=compact"))
    assert "Private training reason" not in issued and "Private shift reason" not in issued
    for width in (1440,390):
        page.set_viewport_size({"width":width,"height":844})
        assert details.evaluate("el=>el.scrollWidth<=el.clientWidth+1")
    card.locator("summary").press("Space")
    expect(details).to_be_hidden()


if __name__ == "__main__":
    with sync_playwright() as pw, launch_browser(pw.chromium) as browser, disposable_server() as (url,password):
        with_accounts(browser,url,password,run)
