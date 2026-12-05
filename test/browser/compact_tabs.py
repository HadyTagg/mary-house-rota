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
    person = next(p for p in request(page, "rota")["people"] if p["id"] == "MH001")
    decision("profile", person=person["id"], role=person["role"], name=person["name"], sex="Not recorded", payRef="")
    navigate(page, "/manager?week=0")
    expect(view.locator(".personrow").first).to_be_visible()

    for width in (320, 390, 768, 1024, 1440):
        page.set_viewport_size({"width": width, "height": 844})
        positions = None
        for name, action in [("leave", "teamLeave"), ("training", "bookTraining"),
                             ("staff", "addStaff"), ("payroll", "closePay")]:
            tab(view, name)
            heading = view.locator(".tab-titlebar h2")
            primary = view.locator(f'[data-action="{action}"]')
            expect(primary).to_be_visible()
            expect(view.locator(".toolbar")).to_have_count(0)
            boxes = [control.bounding_box() for control in (heading, primary)]
            assert max(b["y"] for b in boxes) < min(b["y"] + b["height"] for b in boxes), (width, name, boxes)
            flower = view.locator(".tab-titlebar .title-flower").bounding_box()
            assert flower and flower["width"] > 0 and flower["height"] > 0, (width, name)
            assert boxes[0]["x"] + boxes[0]["width"] <= flower["x"], (width, name)
            assert flower["x"] + flower["width"] <= boxes[1]["x"], (width, name)
            assert view.locator("html").evaluate("e => e.scrollWidth <= e.clientWidth"), (width, name)
            nav = [view.get_by_role("button", name=label).bounding_box() for label in ("Previous week", "Next week")]
            if positions:
                assert positions == nav, (width, name, positions, nav)
            positions = nav
            if name == "payroll":
                report = view.locator("#payReport")
                columns = report.locator("thead th:visible")
                expect(columns).to_have_count(3 if width <= 560 else 5)
                assert report.evaluate("e => e.scrollWidth <= e.clientWidth + 1"), width
                categories = view.get_by_role("checkbox", name="Show hour categories")
                categories.check()
                expect(columns).to_have_count(report.locator("thead th").count())
                expect(columns).to_contain_text(["Dependants’ leave (unpaid)", "Unpaid leave"])
                categories.uncheck()
                expect(primary).to_be_disabled()
                expect(view.locator("#payRefIssues summary")).to_contain_text("1 staff member")
            if name == "staff":
                group = view.locator("#staffRows .directory-group").first
                role = group.locator(".directory-identity").bounding_box()
                team = group.locator(".directory-team").bounding_box()
                if width <= 704:
                    assert role["y"] + role["height"] <= team["y"] + 1
                else:
                    assert role["x"] + role["width"] <= team["x"] + 1
                if width <= 760:
                    find = view.locator(".directory-filters .searchbox").bounding_box()
                    filters = view.locator(".directory-archive").bounding_box()
                    assert filters["x"] >= find["x"] + find["width"] or filters["y"] >= find["y"] + find["height"]
            if name in ("leave", "training"):
                toggle = view.locator(".booking-filter-toggle")
                if width <= 760:
                    expect(toggle).to_have_text("All staff · Selected week")
                    expect(view.locator("#bookingFilters")).to_be_hidden()
                else:
                    expect(toggle).to_be_hidden()
                    staff_box = view.locator("#" + name + "Staff").bounding_box()
                    assert staff_box["y"] >= boxes[1]["y"] + boxes[1]["height"]
        print("PASS management heading layout at", width, flush=True)

    page.set_viewport_size({"width": 390, "height": 844})
    for name, action, total, group, single in [
        ("leave", "teamLeave", "7 h", "3 h", "1 h"),
        ("training", "bookTraining", "3", "2", "1"),
    ]:
        tab(view, name)
        act(view, action)
        expect(view.locator("#drawer")).to_be_visible()
        act(view, "close")
        result = view.locator(".leave-total > strong" if name == "leave" else ".training-count > strong")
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
        expect(result).to_have_text("0 h" if name == "leave" else "0")
        view.locator("#" + name + "Staff").select_option("")
        expect(result).to_have_text(total)

    tab(view, "staff")
    find = view.get_by_role("searchbox")
    directory = view.locator("#staffRows")
    departments = directory.locator(".directory-name h2").all_text_contents()
    assert len(departments) > 1 and departments == sorted(departments, key=str.casefold)
    expect(directory.locator("li")).to_have_count(49)
    nurses = directory.get_by_role("region", name="Registered Nurse", exact=True)
    ids = nurses.locator("[data-profile]").evaluate_all("buttons => buttons.map(b=>b.dataset.profile)")
    names = {p["id"]: p["name"] for p in request(page, "rota")["people"]}
    assert len(ids) > 1 and ids == sorted(ids, key=lambda id: (names[id].split()[-1], names[id]))
    find.fill("Registered Nurse")
    expect(directory.get_by_role("region")).to_have_count(1)
    expect(nurses.locator("li")).to_have_count(len(ids))
    find.fill(ids[0])
    expect(nurses.locator(".rolecount")).to_have_text(f"1 of {len(ids)}")
    find.fill("")
    find.press_sequentially("MH049")
    expect(find).to_be_focused()
    expect(view.locator("#staffRows")).to_contain_text("No matching staff.")
    archived = view.get_by_role("checkbox", name="Include archived")
    archived.check()
    expect(view.locator("#staffRows li")).to_have_count(1)
    expect(view.get_by_role("button", name="Restore", exact=True)).to_be_visible()

    members = view.get_by_role("tab", name="Staff members")
    agencies = view.get_by_role("tab", name="Agencies")
    members.press("ArrowRight")
    expect(agencies).to_be_focused()
    expect(archived).not_to_be_checked()
    expect(view.get_by_role("button", name="Add agency")).to_be_visible()
    tab(view, "leave")
    tab(view, "staff")
    expect(agencies).to_have_attribute("aria-selected", "true")
    agencies.press("Home")
    expect(members).to_be_focused()
    expect(archived).to_be_checked()
    expect(find).to_have_value("MH049")
    view.get_by_role("button", name="Edit profile").click()
    expect(view.get_by_role("heading", name="Working arrangements")).to_be_visible()
    act(view, "close")
    act(view, "addStaff")
    expect(view.locator("#drawer")).to_be_visible()
    act(view, "close")

    tab(view, "payroll")
    expect(view.locator(".period-dates")).to_contain_text("Open payroll handover")
    view.locator("#payPerson").click()
    picker = view.locator("dialog.staff-picker")
    search = picker.get_by_role("searchbox")
    search.fill("DEMO-MH001")
    expect(picker.get_by_text("No matching staff.")).to_be_visible()
    search.fill("MH001")
    expect(picker.locator(".staff-picker-results button")).to_have_text(person["name"] + "MH001")
    search.press("Escape")
    tab_control(view, "handoverChoice").select_option("8/1")
    expect(view.locator(".period-dates")).to_contain_text("Signed v1")
    expect(view.get_by_role("button", name="Unlock period")).to_be_visible()
    view.locator("#payPerson").click()
    search = view.locator("dialog.staff-picker").get_by_role("searchbox")
    search.fill("DEMO-MH001")
    search.press("Enter")
    expect(view.locator(".payScroll caption")).to_contain_text("DEMO-MH001")
    caption = view.locator(".payScroll caption").inner_text()
    prepare_print(view)
    act(view, "printPay")
    pdf = printed(page, view)
    assert caption.split(" · ")[0] in pdf and "Signed v1" in pdf
    assert "Weekend hours" in pdf and "Exceptional hours" in pdf
    assert "Handover options" not in pdf and "Unlock period" not in pdf
    print("PASS booking filters and totals, directory, archived staff and signed handover PDF", flush=True)


if __name__ == "__main__":
    with sync_playwright() as pw, launch_browser(pw.chromium) as browser, disposable_server() as (url, password):
        with_accounts(browser, url, password, run)
