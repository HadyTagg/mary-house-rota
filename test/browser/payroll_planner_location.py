"""A payroll link should reveal the precise rostered shift and leave focus there on close."""
from playwright.sync_api import expect, sync_playwright
from findings import act, disposable_server, launch_browser, tab
from review13 import with_accounts


def assert_card_in_view(button):
    visible = button.evaluate("""button => {
        const row = button.closest("tr");
        const card = button.getBoundingClientRect();
        const column = row.querySelector("th").getBoundingClientRect();
        const grid = row.closest(".scroller").getBoundingClientRect();
        const header = row.closest("table").tHead.getBoundingClientRect();
        const x = (card.left + card.right) / 2;
        return {
            clearOfName: card.left >= column.right,
            insideGrid: card.right <= grid.right && card.top >= grid.top + header.height && card.bottom <= grid.bottom,
            unobscured: [card.top + 3, card.bottom - 3].every(y => button.contains(document.elementFromPoint(x, y))),
        };
    }""")
    assert all(visible.values()), visible


def run(page, manager, signer, other, reader, staff, navigate, request, decision):
    person = "MH048"
    group = next(member["role"] for member in request(page, "rota")["people"] if member["id"] == person)
    early = request(page, "shift", dict(person=person, day=13, kind="Early", parts=[[450, 870]]))
    night = request(page, "shift", dict(person=person, day=13, kind="Night", parts=[[1230, 480]]))
    navigate(page, "/manager?week=0")
    target_group = manager.locator(f'[data-group="{group}"]')
    other_group = manager.locator('[data-group="Registered nurse"]')
    other_group.click()
    target_group.click()
    manager.locator("#role").select_option("Registered nurse")
    manager.locator("#search").fill("someone else")
    tab(manager, "payroll")
    manager.locator("#payPerson").select_option(person)
    period = manager.locator(".period-dates").inner_text()
    for shift in [night, early]:
        manager.locator(f'[data-actual="{shift["id"]}"]').click()
        card = manager.locator(f'.rota-board [data-edit="{shift["id"]}"]')
        drawer = manager.locator("#drawer")
        expect(drawer.locator("#actStart")).to_be_visible()
        expect(manager.locator("#jumpWeek")).to_have_value("2026-12-07")
        expect(target_group).to_have_attribute("aria-expanded", "true")
        if shift == night:
            expect(other_group).to_have_attribute("aria-expanded", "false")
            expect(manager.locator("#role")).to_have_value("")
            expect(manager.locator("#search")).to_have_value("")
        else:
            expect(manager.locator("#role")).to_have_value(group)
            expect(manager.locator("#search")).to_have_value(person)
        expect(manager.locator(".planner-card.sel [data-edit]")).to_have_attribute("data-edit", shift["id"])
        assert_card_in_view(card)
        act(manager, "close")
        expect(card).to_be_focused()
        assert_card_in_view(card)
        if shift == night:
            manager.locator("#role").select_option(group)
            manager.locator("#search").fill(person)
        act(manager, "returnPayroll")
        expect(manager.locator("#payPerson")).to_have_value(person)
        expect(manager.locator(".period-dates")).to_have_text(period)
    print("PASS exact same-day and overnight shifts visible, filters and groups respected, focus and payroll handover restored")


if __name__ == "__main__":
    with sync_playwright() as pw, launch_browser(pw.chromium) as browser, disposable_server() as (url, password):
        with_accounts(browser, url, password, run)
