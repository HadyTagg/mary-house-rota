"""Fixed-height rota cards, independent controls and public absence indicators."""
from playwright.sync_api import expect, sync_playwright
from findings import disposable_server, launch_browser
from review13 import next_future_week, with_accounts


def run(page, manager, signer, other, reader, staff, navigate, request, decision):
    week = next_future_week()
    day, person = week * 7, "MH001"
    course = "Communication skills for supporting people with complex needs"
    private = "Private attendance reason"
    shift = request(page, "shift", dict(person=person, day=day, kind="Custom", parts=[[480,960]]))
    request(page, "shift", dict(person=person, day=day+3, kind="Night", parts=[[1230,480]]))
    sid = decision("session", title=course, day=day, mode="timed", start=600, end=720,
                   people=[person], context="auto")["session"]
    decision("attendance", session=sid, person=person, attendanceMode="leftSick",
             attendStart=615, attendEnd=660, absenceReason=private)
    decision("shiftNote", id=shift["id"], shiftNote="Use the side entrance.")
    decision("booking", person=person, category="Compassionate leave", rows=[dict(day=day+1, leave=120)])
    decision("target", day=day, band="Early", counts={"Registered nurse":2})
    decision("publish", week=week, reason="Check planner cards")
    navigate(page, f"/manager?week={week}")
    navigate(reader, f"/planner?week={week}")
    edit = manager.locator(f'.scroller [data-edit="{shift["id"]}"]')
    shift_card = edit.locator("..")
    for label in ["Unpaid absence","Sick leave","Training affects cover"]:
        expect(shift_card.get_by_role("img",name=label,exact=True)).to_be_visible()
    for kind,amount in [("heart","1h"),("unpaid","15m"),("book","45m")]:
        expect(shift_card.locator(".card-measure").filter(has=manager.locator(f'[data-card-icon="{kind}"]'))).to_have_text(amount)
    expect(manager.locator(".planner-card.leave-chip")).to_have_count(1)
    expect(manager.locator(".gaprow .planner-card").first).to_be_visible()

    for host, view in [(page, manager), (reader, staff)]:
        cards = view.locator(".scroller .chip")
        mixed = cards.filter(has=view.locator(".card-title",has_text=course))
        expect(mixed).to_have_count(1)
        expect(mixed.locator(".card-symbol[aria-label*='Training']")).to_be_visible()
        if view is staff:
            expect(view.locator(".scroller [aria-label*='Sick'],.scroller [aria-label*='Unpaid']")).to_have_count(0)
            issued_shift=cards.filter(has=view.locator(".card-title",has_text="Custom"))
            expect(issued_shift.get_by_role("img",name="Unavailable",exact=True)).to_be_visible()
            expect(issued_shift.get_by_role("img",name="Training affects cover",exact=True)).to_be_visible()
            expect(issued_shift.locator(".card-measure").filter(has=view.locator('[data-card-icon="unavailable"]'))).to_have_text("1h15m")
            expect(mixed).not_to_contain_text(private)
        for width in (1440,390):
            host.set_viewport_size({"width":width,"height":844})
            for fullscreen in (False,True):
                if fullscreen:
                    view.locator('[data-planner-screen="enter"]').click()
                heights=cards.evaluate_all("cards=>Array.from(new Set(cards.map(c=>c.getBoundingClientRect().height)))")
                assert len(heights)==1, (width,fullscreen,heights)
                overflow=cards.evaluate_all("""cs=>cs.filter(c=>c.scrollWidth>c.clientWidth+1)
                    .map(c=>[c.querySelector('.card-title').textContent,c.scrollWidth,c.clientWidth])""")
                assert not overflow, (width,fullscreen,overflow)
                fold=mixed.locator(".card-breakdown")
                toggle=mixed.locator("summary")
                expect(fold).to_be_hidden()
                toggle.press("Enter")
                expect(fold).to_be_visible()
                expect(fold).to_contain_text(course)
                if mixed.locator(".attendance-breakdown").count():
                    expect(fold.locator(".attendance-segment").filter(has_text="Attended")).to_contain_text("45m")
                else:
                    expect(fold).to_contain_text("45 min")
                assert mixed.bounding_box()["height"]>heights[0]
                assert cards.evaluate_all("cs=>new Set(cs.filter(c=>!c.querySelector('details[open]')).map(c=>c.offsetHeight)).size===1")
                toggle.press("Space")
                expect(fold).to_be_hidden()
                assert mixed.bounding_box()["height"]==heights[0]
                if fullscreen:
                    view.locator('[data-planner-screen="exit"]').click()

    drawer=manager.locator("#drawer")
    manager.locator(".gaprow [data-day]").first.click()
    expect(drawer).to_contain_text("Day view")
    drawer.get_by_role("button",name="Close panel").click()
    manager.locator(".planner-card [data-booking]").click()
    expect(drawer.get_by_role("heading",name="Amend compassionate leave")).to_be_visible()
    drawer.get_by_role("button",name="Close panel").click()
    manager.locator(f'thead [data-day="{day}"]').click()
    duty=drawer.locator(f'[data-dutyday="{day}"][data-edit="{shift["id"]}"]').locator("..")
    expect(duty.get_by_role("img",name="Sick leave",exact=True)).to_be_visible()
    duty.locator("summary").press("Space")
    expect(duty.locator(".card-breakdown")).to_contain_text("Unpaid absence during training")
    drawer.get_by_role("button",name="Close panel").click()
    edit.click()
    expect(manager.locator("#drawer")).to_be_visible()
    expect(shift_card.locator(".card-breakdown")).to_be_hidden()


if __name__ == "__main__":
    with sync_playwright() as pw, launch_browser(pw.chromium) as browser, disposable_server() as (url, password):
        with_accounts(browser, url, password, run)
