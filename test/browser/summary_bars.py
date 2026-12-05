"""Check summary header alignment across manager tabs and filter states."""
from playwright.sync_api import expect, sync_playwright
from findings import disposable_server, launch_browser, login, tab


def bounds(header):
    return header.evaluate("""el => {
        const r = el.getBoundingClientRect();
        return [r.x + scrollX, r.y + scrollY, r.width, r.height].map(Math.round);
    }""")


def check(page, url, password):
    page.goto(url + "/manager?week=0")
    login(page, "rowan.ellis", password)
    for width in (320, 390, 461, 600, 768, 901, 1024, 1440):
        page.set_viewport_size({"width": width, "height": 900})
        reference = None
        for name in ("leave", "training", "payroll"):
            tab(page, name)
            header = page.locator(".tab-titlebar + .summary-bar .summary-head")
            expect(header).to_be_visible()
            if reference is None:
                reference = bounds(header)
            assert bounds(header) == reference, (width, name, bounds(header), reference)
            breakdown = page.locator(".summary-breakdown")
            if breakdown.is_hidden():
                header.click()
            expect(breakdown).to_be_visible()
            assert bounds(header) == reference
            header.click()
            expect(breakdown).to_be_hidden()
            if name == "payroll":
                page.locator(".pay-controls summary").click()
                assert bounds(header) == reference
                page.locator(".pay-controls summary").click()
            else:
                toggle = page.locator(".booking-filter-toggle")
                if toggle.is_visible() and toggle.get_attribute("aria-expanded") == "false":
                    toggle.click()
                scope = page.locator(f"#{name}Scope")
                scope.select_option("period")
                if name == "leave":
                    page.locator("#leaveTypeFilter").select_option(label="Dependants’ leave (unpaid)")
                assert bounds(header) == reference, (width, name, bounds(header), reference)
                scope.select_option("week")
                if name == "leave":
                    page.locator("#leaveTypeFilter").select_option("")
                if toggle.is_visible():
                    toggle.click()
                assert bounds(header) == reference


if __name__ == "__main__":
    with sync_playwright() as pw, launch_browser(pw.chromium) as browser, disposable_server() as (url, password):
        check(browser.new_page(), url, password)
