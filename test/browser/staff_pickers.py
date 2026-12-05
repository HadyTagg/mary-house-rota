"""Run against disposable PostgreSQL and the supplied standalone preview."""
from tab_controls import tab_control
import sys
from pathlib import Path

from playwright.sync_api import expect, sync_playwright
from findings import act, commit, disposable_server, launch_browser, login, tab


def exercise(browser, url, password, phone):
    page = browser.new_page(viewport={"width": 420 if phone else 1200, "height": 850}, has_touch=phone)
    page.set_default_timeout(5000)
    page.goto(url)
    app = page.frame_locator("iframe") if phone else page
    login(app, "rowan.ellis", password)
    expect(app.locator(".personrow").first).to_be_visible()
    page.on("dialog", lambda prompt: prompt.accept())
    dialog = app.locator("dialog.staff-picker")
    search = dialog.get_by_role("searchbox")

    def open_picker(field):
        control = (tab_control(app, field) if field in ("leaveStaff", "trainingStaff")
                   else app.locator("#" + field))
        if phone:
            control.tap()
        else:
            control.click()
        expect(search).to_be_focused()
        return control

    def choose(field, query, expected):
        open_picker(field)
        search.fill(query)
        result = dialog.locator(".staff-picker-results button")
        expect(result).to_have_count(1)
        expect(result).to_contain_text(expected)
        search.press("Enter")
        expect(dialog).to_have_count(0)

    act(app, "add")
    quick = open_picker("quickPerson")
    listed = dialog.locator(".staff-picker-results button").all_text_contents()
    ranks = [next(i for i,row in enumerate(listed) if name in row)
             for name in ["Mina Ashby", "Jamie Calder", "Orla Fenwick"]]
    assert ranks == sorted(ranks)
    search.fill("no such name")
    expect(dialog.get_by_text("No matching staff.")).to_be_visible()
    search.press("Escape")
    expect(quick).to_have_value("")
    expect(app.locator("#drawer")).to_be_visible()
    choose("quickPerson", "bÁrTo sas", "Saskia Barton")
    saskia = quick.input_value()
    act(app, "quickDetails")
    editor = app.locator("#who")
    editor.focus()
    editor.press("e")
    expect(search).to_have_value("e")
    search.fill("ellery beck")
    search.press("ArrowDown")
    page.keyboard.press("Enter")
    ellery = editor.input_value()
    assert ellery != saskia
    expect(editor.locator("option:checked")).to_contain_text("Ellery Beck")
    act(app, "save")
    expect(app.locator("#drawer")).to_be_hidden()

    tab(app, "leave")
    act(app, "teamLeave")
    choose("chooseLeaveStaff", saskia.lower(), "Saskia Barton")
    expect(app.locator("#drawer")).to_contain_text("Saskia Barton")
    act(app, "close")
    choose("leaveStaff", ellery.lower(), "Ellery Beck")
    expect(app.locator("#leaveStaff")).to_have_value(ellery)

    tab(app, "training")
    choose("trainingStaff", "sask", "Saskia Barton")
    expect(app.locator("#trainingStaff")).to_have_value(saskia)
    training_width = app.locator("#trainingStaff").bounding_box()["width"]
    act(app, "bookTraining")
    app.locator("#trTitle").fill("Fictional staff search workshop")
    attendees = app.get_by_role("button",name="Choose attendees")
    attendees.focus()
    attendees.press("b")
    expect(search).to_have_value("b")
    for query, recipient in [("bÁrToN sas", saskia), (ellery.lower(), ellery)]:
        search.fill(query)
        result = dialog.locator(".staff-picker-results button")
        expect(result).to_have_count(1)
        expect(result).to_have_attribute("value",recipient)
        search.press("Enter")
        expect(result).to_have_attribute("aria-pressed","true")
    search.fill("unmatched")
    expect(dialog.get_by_role("status").filter(has_text="No matching staff.")).to_be_visible()
    dialog.get_by_role("button",name="Apply selection").click()
    expect(attendees).to_contain_text("2 attendees selected")
    attendees.click()
    search.fill(saskia)
    search.press("Enter")
    search.press("Escape")
    expect(attendees).to_be_focused()
    expect(app.locator("#trPeople option:checked")).to_have_count(2)
    commit(app)
    expect(app.locator(".listitem")).to_contain_text("2 attendees")

    tab(app, "payroll")
    pay = open_picker("payPerson")
    assert abs(pay.bounding_box()["width"] - training_width) < 1
    expect(search).to_have_accessible_name("Find staff by name, ID or payroll reference")
    search.fill("demo-" + saskia.lower())
    matches = dialog.locator(".staff-picker-results button")
    expect(matches).to_have_count(1)
    expect(matches).to_have_text("Saskia Barton" + saskia)
    expect(matches.locator("small")).to_have_text(saskia)
    search.press("Enter")
    expect(pay).to_be_focused()
    expect(pay.locator("option:checked")).to_have_text("Saskia Barton")
    expect(app.locator(".payScroll caption")).to_contain_text("DEMO-" + saskia)
    choose("payPerson", "all staff", "All staff")
    expect(app.locator(".payScroll tfoot")).to_contain_text("All staff total")

    if phone:
        page.evaluate("MarySimulator.navigate('/accounts')")
    else:
        page.goto(url + "/accounts")
    app.locator("#create").click()
    choose("person", saskia.lower(), "Saskia Barton")
    expect(app.locator("#person")).to_have_value(saskia)
    expect(app.locator("#newName")).to_be_empty()
    page.close()
    print("PASS staff pickers", "standalone touch preview" if phone else "PostgreSQL", flush=True)


if __name__ == "__main__":
    with sync_playwright() as playwright:
        with launch_browser(playwright.chromium) as browser:
            exercise(browser, Path(sys.argv[1]).resolve().as_uri(), "Rowan-Demo-26", True)
        with disposable_server() as (url, password), launch_browser(playwright.chromium) as browser:
            exercise(browser, url, password, False)
