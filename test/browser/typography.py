"""Check shared planner type, browser text scaling and the payroll print cascade."""
import sys
from pathlib import Path

from playwright.sync_api import expect, sync_playwright

from findings import act, disposable_server, launch_browser, tab
from review13 import with_accounts


def check_actions(view):
    actions = view.locator("button.btn:visible, .mast-link:visible, .head-menu > summary:visible")
    missing = actions.evaluate_all("""items => items.filter(el =>
        !el.querySelector('svg[aria-hidden="true"] path') ||
        el.querySelector('path[d="undefined"]') ||
        !(el.getAttribute('aria-label') || el.textContent.trim())
    ).map(el => el.outerHTML)""")
    assert not missing, missing


def run(page, manager, signer, other, reader, staff, navigate, request, decision):
    request(page, "shift", dict(person="MH001", day=0, kind="Night", parts=[[1230, 480]]))
    decision("publish", week=0, reason="Check published shift typography")
    navigate(page, "/manager?week=0")
    navigate(reader, "/planner?week=0")
    for view in (manager, staff):
        logo = view.get_by_role("img", name="Martha Trust", exact=True)
        expect(logo).to_be_visible()
        logo.evaluate("image => image.decode()")
        check_actions(view)
    for width in [320, 390, 768, 1440]:
        for host, view in [(page, manager), (reader, staff)]:
            host.set_viewport_size({"width": width, "height": 900})
            expect(view.locator(".chip .time").first).to_be_visible()
            # Change the browser's default font size, as a user can in Settings.
            session = host.context.new_cdp_session(host)
            try:
                for base in [16, 20]:
                    session.send("Page.setFontSizes", {"fontSizes": {"standard": base}})
                    for selector, ratio in [(".time", .75), (".shiftline", .875), (".person", .875), ("#jumpWeek", 1)]:
                        expect(view.locator(selector).first).to_have_css("font-size", f"{base * ratio:g}px")
                    assert view.locator("html").evaluate("el => el.scrollWidth <= el.clientWidth"), (width, base)
            finally:
                session.send("Page.setFontSizes", {"fontSizes": {"standard": 16}})
                session.detach()
        if width <= 390:
            links = manager.get_by_role("navigation", name="Main menu").get_by_role("button").all()
            assert len(links) == 5 and len({b.bounding_box()["y"] for b in links}) == 1
        board = manager.locator(".rota-board .boardtop").bounding_box()
        toolbar = manager.locator(".planner-toolbar").bounding_box()
        assert board["x"] <= toolbar["x"] and toolbar["x"] + toolbar["width"] <= board["x"] + board["width"] + 1
        if width == 1440:
            tabs = manager.locator(".tabs").bounding_box()
            assert abs((tabs["y"] + tabs["height"]/2) - (toolbar["y"] + toolbar["height"]/2)) < 1
    page.set_viewport_size({"width": 320, "height": 844})
    nav = manager.get_by_role("navigation", name="Rota workspaces")
    expect(nav.get_by_role("button")).to_have_count(7)
    assert nav.evaluate("el => el.scrollWidth <= el.clientWidth + 1")
    key = manager.get_by_role("button", name="Rota key")
    key.press("Enter")
    expect(manager.locator(".legend")).to_be_visible()
    key.press("Enter")
    expect(manager.locator(".legend")).to_be_hidden()
    for view, search in [(manager, "#search"), (staff, "#find")]:
        view.locator(search).fill("absent-name-fixture")
        view.get_by_role("button", name="Clear filters").click()
        expect(view.locator(search)).to_be_focused()
        expect(view.locator(".personrow").first).to_be_visible()
    nav.get_by_role("button", name="Shift overview").press("Enter")
    expect(nav.get_by_role("button", name="Shift overview")).to_be_focused()
    days = manager.get_by_label("Days shown")
    days.select_option("2")
    cover = manager.locator(".cover-scroll")
    expect(cover.locator("thead th")).to_have_count(2)
    assert cover.evaluate("el => el.scrollWidth <= el.clientWidth + 1")
    cover.locator('[data-cover-index="2"]').first.click()
    expect(manager.get_by_role("dialog")).to_be_visible()
    act(manager, "close")
    days.select_option("")
    expect(cover.locator("thead th")).to_have_count(8)
    nav.get_by_role("button", name="Week planner").click()
    page.set_viewport_size({"width": 1440, "height": 900})
    expect(manager.locator(".headingline")).to_have_text("Weekly rota")
    for label, icon in [("Copy week", "copy"), ("Publish week", "publish")]:
        manager.get_by_role("button", name=label, exact=True).locator(f'svg[data-icon="{icon}"]').click()
        expect(manager.locator('#drawer [data-action="commitDecision"]')).to_have_text(label)
        check_actions(manager)
        act(manager, "close")
    manager.locator(".card-edit").first.click()
    manager.get_by_role("button", name="Add note").locator('svg[data-icon="note"]').click()
    expect(manager.locator("#shiftNote")).to_be_visible()
    check_actions(manager)
    act(manager, "close")
    navigate(page, "/settings?week=0")
    expect(manager.locator(".settings-group h2")).to_have_text(["Rota planning", "Payroll", "Staff administration"])
    for width in [320, 390, 768, 1024, 1440]:
        page.set_viewport_size({"width": width, "height": 900})
        groups = manager.locator(".settings-group").all()
        top = [group.bounding_box()["y"] for group in groups]
        assert (len(set(top)) == 1) == (width >= 1120)
        rows = groups[0].locator(".setting-item").all()
        assert all(row.bounding_box()["height"] >= 44 for row in rows)
        assert manager.locator("html").evaluate("el => el.scrollWidth <= el.clientWidth")
    for width in (320, 1440):
        page.set_viewport_size({"width": width, "height": 760})
        for action in ["shiftTypes", "shiftSettings", "rules", "overviewRoles", "editPeriod", "weekendSettings", "manageRoles"]:
            trigger = manager.locator(f'.setting-item[data-action="{action}"]')
            trigger.click()
            dialog = manager.get_by_role("dialog")
            expect(dialog).to_be_visible()
            expect(dialog.locator(".eyebrow")).to_have_css("text-transform", "none")
            close = dialog.get_by_role("button", name="Close panel")
            expect(close).to_be_focused()
            assert dialog.locator(".drawer-main").evaluate("el => el.scrollWidth <= el.clientWidth")
            footer = dialog.locator(".drawer-foot").bounding_box()
            assert footer and footer["y"] + footer["height"] <= 761
            check_actions(manager)
            close.press("Escape")
            expect(trigger).to_be_focused()
    manager.get_by_role("button", name="Manage accounts").click()
    expect(manager.get_by_role("heading", name="Accounts", exact=True)).to_be_visible()
    account_search = manager.locator("#accountSearch")
    account_search.fill("fixture.signer")
    expect(manager.locator(".account-row:visible")).to_have_count(1)
    manager.locator(".account-row:visible").click()
    manager.get_by_role("button", name="Cancel").click()
    expect(account_search).to_have_value("fixture.signer")
    expect(manager.locator(".account-row:visible")).to_be_focused()
    check_actions(manager)
    navigate(page, "/audit?week=0")
    expect(manager.locator("#auditExport")).to_be_visible()
    check_actions(manager)
    navigate(page, "/manager?week=0")
    expect(manager.locator(".tab[data-action=payroll]")).to_have_text("Payroll")
    tab(manager, "payroll")
    expect(manager.locator(".pay .tab-titlebar h2")).to_have_text("Payroll")
    check_actions(manager)
    cells = manager.locator(".payScroll th, .payScroll td")
    assert cells.count() > 1
    for medium, size in [("screen", 14), ("print", 10 * 96 / 72)]:
        page.emulate_media(media=medium)
        sizes = cells.evaluate_all("cells => [...new Set(cells.map(el => parseFloat(getComputedStyle(el).fontSize)))]")
        assert len(sizes) == 1 and abs(sizes[0] - size) < .01, (medium, sizes)


if __name__ == "__main__":
    with sync_playwright() as pw, launch_browser(pw.chromium) as browser:
        if len(sys.argv) > 1:
            with_accounts(browser, Path(sys.argv[1]).resolve().as_uri(), None, run)
        else:
            with disposable_server() as (url, password):
                with_accounts(browser, url, password, run)
