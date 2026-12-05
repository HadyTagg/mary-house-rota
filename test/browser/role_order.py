"""Verify a collapsed group can move without moving staff or changing previous issues."""
from playwright.sync_api import expect, sync_playwright

from findings import disposable_server, launch_browser
from review13 import with_accounts


def assert_surname_order(view):
    groups = view.locator(".role-row").evaluate_all("""rows => rows.map(row => {
        const names = [];
        for (let r = row.nextElementSibling; r && !r.matches('.role-row'); r = r.nextElementSibling) {
            const person = r.querySelector('.person');
            if (person) names.push(person.lastChild.textContent.replace(/ · You$/, ''));
        }
        return names;
    })""")
    assert any(len(names) > 1 for names in groups)
    for names in groups:
        assert names == sorted(names, key=lambda name: (name.split()[-1].casefold(), name.casefold()))


def run(page, view, signer, other, reader, staff, navigate, request, decision):
    decision("publish", week=0, reason="Original role order")
    navigate(page, "/manager?week=0")
    rows = view.locator(".role-row")
    toggles = rows.locator(".gline")
    expect(toggles.first).to_be_visible()
    original = toggles.all_text_contents()
    assert_surname_order(view)
    names = view.locator(".person").all_text_contents()
    expect(rows.locator(".role-grip")).to_have_count(0)
    toggles.first.click()
    source = view.locator(".role-grip")
    expect(source).to_have_count(1)
    source.scroll_into_view_if_needed()
    start = toggles.first.bounding_box()
    target = toggles.nth(1).bounding_box()
    page.mouse.move(start["x"] + 10, start["y"] + 10)
    page.mouse.down()
    page.mouse.move(target["x"] + 36, target["y"] + target["height"] * .9, steps=8)
    page.mouse.up()
    expect(toggles.first).to_have_text(original[1])
    expect(toggles.nth(1)).to_have_attribute("aria-expanded", "false")
    expect(toggles.first).to_have_attribute("aria-expanded", "true")
    source.press("ArrowUp")
    expect(toggles.first).to_have_text(original[0])
    source.press("ArrowDown")
    expect(toggles.first).to_have_text(original[1])
    # Touch drag upwards on a phone, then restore the chosen order for publication.
    page.set_viewport_size({"width": 390, "height": 844})
    toggles.first.click()
    grips = rows.locator(".role-grip")
    expect(grips).to_have_count(2)
    grips.first.scroll_into_view_if_needed()
    start = grips.nth(1).bounding_box()
    end = grips.first.bounding_box()
    touch = page.context.new_cdp_session(page)
    try:
        touch.send("Emulation.setTouchEmulationEnabled", {"enabled": True})
        for event, box in [("touchStart", start), ("touchMove", end)]:
            touch.send("Input.dispatchTouchEvent", {"type": event, "touchPoints": [{"x": box["x"] + 12, "y": box["y"] + 6}]})
        touch.send("Input.dispatchTouchEvent", {"type": "touchEnd", "touchPoints": []})
    finally:
        touch.detach()
    expect(toggles.first).to_have_text(original[0])
    grips.first.press("ArrowDown")
    expect(toggles.first).to_have_text(original[1])
    navigate(page, "/manager?week=1")
    expect(toggles.first).to_have_text(original[1])
    assert sorted(names) == sorted(view.locator(".person").all_text_contents())
    options = view.locator("#role option").all_text_contents()[1:]
    assert options == sorted(options, key=str.casefold)
    navigate(reader, "/planner?week=0")
    published = staff.locator(".role-row .gline")
    expect(published.first).to_be_visible()
    before = published.all_text_contents()
    assert_surname_order(staff)
    decision("publish", week=0, reason="Updated role order")
    navigate(reader, "/planner?week=0")
    expect(published.first).to_have_text(before[1])
    assert published.all_text_contents() == [before[1], before[0], *before[2:]]

    navigate(page, "/settings")
    view.get_by_role("button", name="Manage roles").click()
    row = view.get_by_role("button", name="Edit Maintenance Supervisor", exact=True)
    for width in [320, 390, 1440]:
        page.set_viewport_size({"width": width, "height": 738})
        label = row.get_by_text("Maintenance Supervisor", exact=True).bounding_box()
        edit = row.get_by_text("Edit", exact=True).bounding_box()
        assert label["x"] + label["width"] <= edit["x"] + 1
        assert label["y"] < edit["y"] + edit["height"] and edit["y"] < label["y"] + label["height"]
        assert row.evaluate("button => button.clientWidth >= button.scrollWidth")


if __name__ == "__main__":
    with sync_playwright() as pw, launch_browser(pw.chromium) as browser, disposable_server() as (url, password):
        with_accounts(browser, url, password, run)
