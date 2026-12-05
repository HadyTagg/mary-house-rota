"""Exercise the audit workspace on PostgreSQL, or pass a standalone preview URL or path."""
import csv
import sys
from pathlib import Path
from playwright.sync_api import expect, sync_playwright
from findings import disposable_server, launch_browser, login, open_audit_filters

def exercise(browser, url, password, demo=False):
    with browser.new_context(viewport={"width": 390 if demo else 1440, "height": 860}) as context:
        page = context.new_page()
        page.goto(url if demo else url + "/audit")
        view = page.frame_locator("iframe") if demo else page
        errors = []
        page.on("pageerror", lambda error: errors.append(str(error)))
        login(view, "rowan.ellis", password)
        if demo:
            expect(view.locator(".personrow").first).to_be_visible()
            view.locator("body").evaluate("()=>MaryAccess.go('/audit')")
        expect(view.locator("#auditStatus")).to_contain_text("Page 1")
        view.locator("body").evaluate("""()=>MaryAccess.call("shift",{
            person:"MH001",day:3,kind:"Early",parts:[[450,870]]})""")
        open_audit_filters(view, advanced=False)
        view.locator('[name="area"]').select_option("Rota")
        view.locator('[name="person"]').fill("MH001")
        view.locator('[name="withChanges"]').check()
        view.get_by_role("button", name="Search", exact=True).click()
        row = view.locator(".audit-row")
        expect(row).to_have_count(1)
        row.locator(":scope > summary").focus()
        page.keyboard.press("Enter")
        expect(row.locator(".audit-changes")).to_contain_text("07:30–14:30")
        expect(row.locator(".audit-technical")).not_to_have_attribute("open", "")
        row.get_by_role("button", name="Related operation").click()
        expect(view.locator("#auditContext")).to_contain_text("Operation")
        view.get_by_role("button", name="Back to results").click()
        expect(view.locator("#auditContext")).to_contain_text("MH001")
        with page.expect_download() as download:
            view.get_by_role("button", name="Export filtered CSV").click()
        with open(download.value.path(), encoding="utf-8-sig") as source:
            rows = list(csv.DictReader(source))
        assert len(rows) == 1 and rows[0]["action"] == "Add shift"
        view.locator(".audit-latest.completed").click()
        expect(view.locator(".audit-row[open] .audit-facts")).to_contain_text("#"+rows[0]["id"])
        view.get_by_role("button",name="Back to results").click()
        view.get_by_role("button",name="Remove filter: Staff · MH001").click()
        expect(view.locator("#auditContext")).not_to_contain_text("MH001")
        expect(view.locator("#auditContext")).to_contain_text("Rota")
        expect(view.locator('[name="person"]')).to_have_value("")
        view.locator("#auditReset").click()
        expect(view.locator('[name="person"]')).to_have_value("")
        for width in (375, 768, 1440):
            page.set_viewport_size({"width": width, "height": 860})
            assert view.locator("body").evaluate("()=>document.documentElement.scrollWidth <= innerWidth")
        assert not errors, errors

if __name__ == "__main__":
    with sync_playwright() as pw, launch_browser(pw.chromium) as browser:
        if len(sys.argv) > 1:
            url = sys.argv[1]
            exercise(browser, url if "://" in url else Path(url).resolve().as_uri(), "Rowan-Demo-26", True)
        else:
            with disposable_server() as (url, password):
                exercise(browser, url, password)
