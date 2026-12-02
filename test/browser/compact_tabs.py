"""Compact management headings, booking filters, the directory and signed handover printing."""
from playwright.sync_api import expect, sync_playwright

from findings import act, disposable_server, launch_browser, tab
from handover_pdf import prepare_print, printed
from review13 import with_accounts
from tab_controls import match_staff, tab_control


def run(page, view, signer, other, reader, staff, navigate, request, decision):
    for person, minutes in [("MH001", 60), ("MH002", 120), ("MH010", 240)]:
        decision("booking", person=person, category="Compassionate leave", rows=[dict(day=1, leave=minutes)])
        decision("session", people=[person], day=2, mode="direct", credit=30, title="Workshop " + person)
    decision("archiveStaff", person="MH049", archived=True)
    decision("close", start=4, weeks=8)
    navigate(page, "/manager?week=0")
    expect(view.locator(".personrow").first).to_be_visible()

    for width in (320, 390, 768, 1024, 1440):
        page.set_viewport_size({"width": width, "height": 844})
        positions = None
        for name, action in [("leave", "teamLeave"), ("training", "bookTraining"),
                             ("staff", "addStaff"), ("payroll", "closePay")]:
            tab(view, name)
            heading = view.locator(".compact-head h3")
            primary = view.locator(f'.compact-head [data-action="{action}"]')
            expect(primary).to_be_visible()
            expect(view.locator(".toolbar")).to_have_count(0)
            boxes = [control.bounding_box() for control in (heading, primary)]
            assert max(b["y"] for b in boxes) < min(b["y"] + b["height"] for b in boxes), (width, name, boxes)
            assert view.locator("html").evaluate("e => e.scrollWidth <= e.clientWidth"), (width, name)
            nav = [view.get_by_role("button", name=label).bounding_box() for label in ("Previous week", "Next week")]
            if positions:
                assert positions == nav, (width, name, positions, nav)
            positions = nav
            if name == "staff" and width <= 760:
                find = view.locator(".staff-head .searchbox").bounding_box()
                filters = view.locator("#archiveFilters").bounding_box()
                assert 0 < filters["x"] - find["x"] - find["width"] <= 10
            if name in ("leave", "training"):
                toggle = view.locator(".booking-filter-toggle")
                if width <= 760:
                    expect(toggle).to_have_text("All staff · Selected week")
                    expect(view.locator("#bookingFilters")).to_be_hidden()
                else:
                    expect(toggle).to_be_hidden()
                    staff_box = view.locator("#" + name + "Staff").bounding_box()
                    assert boxes[0]["y"] < staff_box["y"] + staff_box["height"] <= boxes[1]["y"] + boxes[1]["height"] + 2
        print("PASS management heading layout at", width, flush=True)

    page.set_viewport_size({"width": 390, "height": 844})
    for name, action, total, group, single in [
        ("leave", "teamLeave", "7 h", "3 h", "1 h"),
        ("training", "bookTraining", "3 sessions", "2 sessions", "1 session"),
    ]:
        tab(view, name)
        act(view, action)
        expect(view.locator("#drawer")).to_be_visible()
        act(view, "close")
        result = view.locator(".leave-total > strong")
        expect(result).to_have_text(total)
        match_staff(view, name + "Staff", "MH00")
        expect(result).to_have_text(group)
        scope = view.locator("#" + name + "Scope")
        scope.select_option("all")
        toggle = view.locator(".booking-filter-toggle")
        toggle.click()
        expect(toggle).to_have_text("Matching “MH00” · All dates")
        tab_control(view, name + "Staff").click()
        picker = view.locator("dialog.staff-picker")
        expect(picker.get_by_role("searchbox")).to_have_value("MH00")
        picker.get_by_role("searchbox").fill("MH001")
        picker.get_by_role("searchbox").press("Enter")
        expect(result).to_have_text(single)
        view.locator("#" + name + "Staff").click()
        search = picker.get_by_role("searchbox")
        search.fill("no such staff")
        search.press("Enter")
        expect(result).to_have_text("0 h" if name == "leave" else "0 sessions")
        view.locator("#" + name + "Staff").select_option("")
        expect(result).to_have_text(total)

    tab(view, "staff")
    find = view.get_by_role("searchbox")
    find.press_sequentially("MH049")
    expect(find).to_be_focused()
    expect(view.locator("#staffRows")).to_have_text("No matching staff.")
    filters = view.locator("#archiveFilters summary")
    filters.click()
    view.get_by_label("Include archived staff").check()
    expect(view.locator("#staffRows .listitem")).to_have_count(1)
    expect(view.locator("#staffRows")).to_contain_text("Restore")
    view.get_by_label("Include archived staff").press("Escape")
    expect(filters).to_be_focused()
    expect(filters).to_have_text("Filters · Archived")
    act(view, "addStaff")
    expect(view.locator("#drawer")).to_be_visible()
    act(view, "close")

    tab(view, "payroll")
    expect(view.locator(".period-dates")).to_contain_text("Open payroll handover")
    tab_control(view, "handoverChoice").select_option("8/1")
    expect(view.locator(".period-dates")).to_contain_text("Signed v1")
    expect(view.get_by_role("button", name="Unlock period")).to_be_visible()
    view.locator("#payPerson").click()
    search = view.locator("dialog.staff-picker").get_by_role("searchbox")
    search.fill("MH001")
    search.press("Enter")
    caption = view.locator(".payScroll caption").inner_text()
    prepare_print(view)
    act(view, "printPay")
    pdf = printed(page, view)
    assert caption.split(" · ")[0] in pdf and "Signed v1" in pdf
    assert "Handover options" not in pdf and "Unlock period" not in pdf
    print("PASS booking filters and totals, directory, archived staff and signed handover PDF", flush=True)


if __name__ == "__main__":
    with sync_playwright() as pw, launch_browser(pw.chromium) as browser, disposable_server() as (url, password):
        with_accounts(browser, url, password, run)
