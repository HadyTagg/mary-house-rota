"""The weekly planner can fill the screen on both surfaces without changing the rota."""
from playwright.sync_api import expect, sync_playwright

from findings import disposable_server, launch_browser
from review13 import iso, next_future_week, with_accounts


def visible_staff(grid):
    return grid.evaluate("""grid => {
        const top = grid.querySelector('thead').getBoundingClientRect().bottom;
        const bottom = grid.getBoundingClientRect().bottom;
        return [...grid.querySelectorAll('.personrow')].filter(row => {
            const box = row.getBoundingClientRect();
            return box.top >= top && box.bottom <= bottom;
        }).length;
    }""")


def run(page, manager, signer, other, reader, staff, navigate, request, decision):
    week = next_future_week()
    request(page, "shift", dict(person="MH001", day=week * 7, kind="Early", parts=[[450, 870]]))
    decision("publish", week=week, reason="Check the fullscreen planner")
    for host, view, route in [(page, manager, "/manager"), (reader, staff, "/planner")]:
        host.bring_to_front()
        navigate(host, f"{route}?week={week}")
        root = view.locator("html")
        enter = view.get_by_role("button", name="Full screen", exact=True)
        leave = view.get_by_role("button", name="Exit full screen", exact=True)
        zoom_out = view.get_by_role("button", name="Zoom out", exact=True)
        zoom_in = view.get_by_role("button", name="Zoom in", exact=True)
        level = view.locator(".planner-zoom output")
        grid = view.locator(".scroller")
        host.set_viewport_size({"width": 1366, "height": 768})
        expect(view.locator(".personrow")).to_have_count(50)
        normal = visible_staff(grid)
        normal_height = grid.bounding_box()["height"]
        original = grid.inner_text()
        expect(level).to_be_hidden()
        enter.focus()
        enter.press("Enter")
        expect(leave).to_be_focused()
        expect(view.locator("html:fullscreen.planner-fullscreen")).to_have_count(1)
        expect(view.locator("#mast")).to_be_hidden()
        expect(view.locator(".planner-toolbar")).to_be_hidden()
        expect(view.locator(".legend")).to_be_hidden()
        assert grid.inner_text() == original
        expanded = visible_staff(grid)
        print(f"{route}, 1366 × 768: {normal} → {expanded} full staff rows", flush=True)
        assert expanded > normal
        assert grid.evaluate("e => e.getBoundingClientRect().bottom === innerHeight")
        expect(level).to_have_text("100%")
        for button, icon in [(zoom_out, "minus"), (zoom_in, "plus")]:
            expect(button).to_have_text("")
            expect(button.locator(f'svg[data-icon="{icon}"]')).to_have_count(1)
        zoom_width = view.get_by_role("group", name="Planner zoom").bounding_box()["width"]
        toolbar_height = leave.bounding_box()["height"]
        for _ in range(4):
            zoom_out.click()
        expect(zoom_out).to_be_disabled()
        expect(level).to_have_text("60%")
        assert view.get_by_role("group", name="Planner zoom").bounding_box()["width"] == zoom_width
        at_minimum = visible_staff(grid)
        assert at_minimum > expanded
        print(f"{route}, fullscreen at 100% → 60%: {expanded} → {at_minimum} full staff rows", flush=True)
        assert leave.bounding_box()["height"] == toolbar_height
        assert grid.evaluate("e => Math.abs(e.querySelector('table').getBoundingClientRect().width - e.clientWidth) < 2")
        if route == "/manager":
            view.locator("[data-edit]").first.click()
            expect(view.locator("#drawer")).to_be_visible()
            view.get_by_role("button", name="Close panel").click()
            expect(leave).to_be_visible()
        else:
            expect(view.locator("[data-new], [data-edit]")).to_have_count(0)
        view.locator("#next").click()
        expect(view.locator("#jumpWeek")).to_have_value(iso((week + 1) * 7))
        expect(leave).to_be_visible()
        expect(level).to_have_text("60%")
        if route == "/planner":
            expect(view.locator(".empty-published")).to_be_visible()
        else:
            view.locator(f'[data-new="MH001,{(week + 1) * 7}"]').click()
            view.locator('[data-quick="Early"]').click()
            expect(view.locator("#drawer")).to_be_hidden()
            expect(view.locator("[data-edit]")).to_have_count(1)
            expect(leave).to_be_visible()
        view.locator("#prev").click()
        expect(view.locator(".personrow")).to_have_count(50)
        for _ in range(8):
            zoom_in.click()
        expect(zoom_in).to_be_disabled()
        expect(level).to_have_text("140%")
        assert visible_staff(grid) < expanded
        if route == "/manager":
            leave.click()
        else:
            root.evaluate("() => document.exitFullscreen()")
        expect(enter).to_be_focused()
        expect(level).to_be_hidden()
        assert grid.locator("table").evaluate("t => getComputedStyle(t).zoom") == "1"
        expect(view.locator(".planner-fullscreen, :fullscreen")).to_have_count(0)
        assert grid.bounding_box()["height"] == normal_height
        assert grid.inner_text() == original

        # Embedded browsers can deny a native request. The same controls must still work.
        root.evaluate("""root => { root.requestFullscreen = () => Promise.reject(new Error('Unavailable')); }""")
        host.set_viewport_size({"width": 320, "height": 844})
        filter_box = view.locator("#role")
        filter_box.select_option(index=1)
        kept_role = filter_box.input_value()
        filtered = view.locator(".personrow").count()
        enter.click()
        expect(leave).to_be_visible()
        expect(level).to_have_text("140%")
        initial_width = grid.evaluate("e => e.scrollWidth")
        zoom_out.click()
        assert grid.evaluate("e => e.scrollWidth") < initial_width
        assert root.evaluate("e => e.scrollWidth <= innerWidth && !document.fullscreenElement")
        assert leave.bounding_box()["x"] + leave.bounding_box()["width"] <= 320
        assert grid.evaluate("e => e.scrollWidth > e.clientWidth")
        expect(view.locator(".personrow")).to_have_count(filtered)
        if route == "/manager":
            view.locator("[data-new]").first.click()
            expect(view.locator("#drawer")).to_be_visible()
            host.keyboard.press("Escape")
            expect(view.locator("#drawer")).to_be_hidden()
            expect(leave).to_be_visible()
        host.keyboard.press("Escape")
        expect(enter).to_be_focused()
        expect(filter_box).to_have_value(kept_role)
        expect(view.locator(".personrow")).to_have_count(filtered)


if __name__ == "__main__":
    with sync_playwright() as pw, launch_browser(pw.chromium) as browser, disposable_server() as (url, password):
        with_accounts(browser, url, password, run)
