"""Leave bookings, planner symbols, and shift and training sickness share the Leave view."""
from playwright.sync_api import expect, sync_playwright
from findings import act, commit, disposable_server, launch_browser, login
from review13 import iso


def check_booking(page, url, password):
    page.goto(url + "/manager?week=0")
    login(page, "rowan.ellis", password)
    categories = ("Annual leave", "Compassionate leave", "Maternity leave", "Sick leave", "Dependants’ leave (unpaid)", "Unpaid leave")
    legend = {name: page.locator(".legend .key").filter(has_text=name).locator("svg").get_attribute("data-card-icon")
              for name in categories}
    page.goto(url + "/leave?week=0")
    for name, icon in legend.items():
        symbol = page.locator(".leave-breakdown dt").filter(has_text=name).locator("svg")
        expect(symbol).to_have_attribute("data-card-icon", icon)
    drawer = page.locator("#drawer")
    act(page, "teamLeave")
    drawer.locator("#chooseLeaveStaff").select_option("MH001")
    drawer.locator("#leaveDateMode").select_option("dates")
    drawer.locator("#leaveTo").fill(iso(7))
    for day in (0, 2, 7):
        drawer.locator(f"#lh{day}").fill("2")
    for day in (1, 3, 4, 5, 6):
        drawer.locator(f"#inc{day}").uncheck()
        expect(drawer.locator(f"#lh{day}")).to_be_hidden()
    reason = "Family appointment <b>confirmed</b> & rescheduled"
    drawer.locator("#absenceReason").fill(reason)
    commit(page)

    record = page.locator(".leave-item")
    expect(page.locator(".leave-total > strong")).to_have_text("4 h")
    expect(record.locator(".leave-symbol svg")).to_have_attribute("data-card-icon", legend["Annual leave"])
    expect(record).to_contain_text("Part of a longer booking")
    expect(record.locator(".leave-reason p")).to_have_text(reason)
    expect(record.locator(".leave-reason b")).to_have_count(0)
    record.locator("summary").click()
    expect(record.locator("li")).to_have_count(2)
    record.get_by_role("button", name="Cancel booking").click()
    expect(drawer.locator("summary")).to_contain_text("3 dates · 6 h")
    expect(drawer).to_contain_text("Only the leave credit is removed.")
    act(page, "close")

    page.locator("#leaveScope").select_option("all")
    expect(page.locator(".leave-total > strong")).to_have_text("6 h")
    expect(record).not_to_contain_text("Part of a longer booking")
    record.get_by_role("button", name="Cancel booking").click()
    commit(page)
    expect(page.get_by_text("No leave in this view")).to_be_visible()
    expect(page.locator(".leave-total > strong")).to_have_text("0 h")


    # Start in Leave and follow the actual shift or training attendance record.
    def post(route, payload):
        response = page.request.post(url + "/api/" + route, data=payload)
        assert response.ok, response.text()
        return response.json()

    def select_leave(person, category):
        act(page, "teamLeave")
        drawer.locator("#chooseLeaveStaff").select_option(person)
        drawer.locator("#leaveType").select_option(category)

    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    state = page.request.get(url + "/api/rota").json()
    post("decision", dict(type="session", rev=state["ledger"]["rev"], title="Manual Handling",
                          people=["MH001"], day=0, mode="timed", start=540, end=600))
    post("shift", dict(person="MH002", day=1, kind="Early", parts=[[450,870]]))
    page.goto(url + "/leave?week=0")
    for person, category in [("MH003","Dependants’ leave (unpaid)"), ("MH004","Unpaid leave")]:
        select_leave(person, category)
        expect(drawer.locator("#unpaidLeaveHint")).to_be_visible()
        drawer.locator("#weekHours").fill("3")
        commit(page)
    select_leave("MH002", "Sick leave")
    drawer.locator("#sicknessDay").fill(iso(1))
    drawer.locator("[data-sourcesickness]").click()
    expect(drawer.locator("#sickMode")).to_have_value("whole")
    drawer.locator("#absenceReason").fill("Shift illness")
    commit(page)
    select_leave("MH001", "Sick leave")
    drawer.get_by_role("button", name="Manual Handling", exact=False).click()
    expect(drawer.locator("#attMode")).to_have_value("sick")
    drawer.locator("#absenceReason").fill("Course illness")
    commit(page)
    page.goto(url + "/leave?week=0")
    expect(page.locator(".leave-total strong")).to_have_text("14 h")
    sick = page.locator(".leave-breakdown > div").filter(has_text="Sick leave")
    expect(sick.locator("dd")).to_have_text("8 h")
    expect(page.locator(".leave-item")).to_have_count(4)
    types = page.get_by_role("combobox", name="Leave type", exact=True)
    expect(page.locator("#leaveBreakdown summary")).to_contain_text("Hours by type")
    expect(sick).to_be_hidden()
    page.locator("#leaveBreakdown summary").press("Enter")
    expect(sick).to_be_visible()
    types.select_option("Sick leave")
    expect(page.locator(".leave-total strong")).to_have_text("8 h")
    expect(page.locator(".leave-item")).to_have_count(2)
    expect(page.locator(".leave-item .leave-reason p")).to_have_text(["Course illness", "Shift illness"])
    page.locator("#leaveStaff").select_option("MH001")
    expect(page.locator(".leave-total strong")).to_have_text("1 h")
    types.select_option("Unpaid leave")
    expect(page.get_by_text("No leave in this view")).to_be_visible()
    page.get_by_role("button", name="Show all leave types").click()
    expect(types).to_have_value("")
    expect(page.locator("#leaveStaff")).to_have_value("MH001")
    expect(page.locator(".leave-total strong")).to_have_text("1 h")
    page.locator("#leaveStaff").select_option("")
    types.select_option("Unpaid leave")
    expect(page.locator(".leave-item")).to_have_count(1)
    expect(page.locator(".leave-reason")).to_have_count(0)
    act(page, "teamLeave")
    drawer.locator("#chooseLeaveStaff").select_option("MH004")
    expect(drawer.locator("#leaveType")).to_have_value("Unpaid leave")
    act(page, "close")
    types.select_option("Sick leave")
    page.set_viewport_size({"width":375,"height":812})
    toggle=page.locator(".booking-filter-toggle")
    expect(toggle).to_contain_text("Sick leave")
    toggle.click()
    expect(types).to_be_visible()
    types.select_option("")
    page.set_viewport_size({"width":1280,"height":900})
    page.get_by_role("button", name="View training attendance").click()
    drawer.locator("#attMode").select_option("full")
    commit(page)
    page.goto(url + "/leave?week=0")
    expect(sick.locator("dd")).to_have_text("7 h")
    expect(page.locator(".leave-total strong")).to_have_text("13 h")
    # Long-term sick leave spans contract changes without inventing partial-week hours.
    person = "MH005"
    state = page.request.get(url + "/api/rota").json()
    post("decision", dict(type="contract", rev=state["ledger"]["rev"], person=person,
                          week=0, pattern=[1800, 2100]))
    page.goto(url + "/leave?week=0")
    select_leave(person, "Sick leave")
    drawer.locator("#sicknessDay").fill(iso(2))
    drawer.get_by_role("button", name="Record sickness without a shift").click()
    drawer.locator("#periodSickTo").fill(iso(21))
    expect(drawer.locator("#periodSickHours0")).to_be_empty()
    expect(drawer.locator("#periodSickHours1")).to_have_value("35")
    expect(drawer.locator("#periodSickHours2")).to_have_value("30")
    expect(drawer.locator("#periodSickHours3")).to_be_empty()
    expect(drawer.locator(".sick-week-row input")).to_have_count(4)
    assert drawer.locator(".sick-week-row input").evaluate_all("els=>els.map(el=>el.id)") == [
        "periodSickHours0","periodSickHours1","periodSickHours2","periodSickHours3"]
    drawer.locator("#absenceReason").fill("Phased recovery")
    drawer.locator("#periodSickHours0").fill("12")
    drawer.locator("#periodSickHours3").fill("0")
    expect(drawer.locator("#periodSickSummary")).to_contain_text("77 h")
    commit(page)
    expect(sick.locator("dd")).to_have_text("19 h")
    entry = page.locator(".leave-item").filter(has_text="Sickness without a shift")
    expect(entry).to_contain_text("12 h")
    expect(entry.locator(".leave-reason")).to_contain_text("Phased recovery")
    entry.get_by_role("button", name="Amend booking").click()
    expect(drawer.locator("#periodSickHours0")).to_have_value("12")
    drawer.locator("#periodSickHours0").fill("9")
    commit(page)
    expect(entry).to_contain_text("9 h")
    entry.get_by_role("button", name="Cancel booking").click()
    expect(drawer).to_contain_text("9 h")
    commit(page)
    expect(sick.locator("dd")).to_have_text("7 h")
    page.locator("#leaveScope").select_option("all")
    expect(entry).to_have_count(3)
    expect(sick.locator("dd")).to_have_text("72 h")
    assert not errors, errors


if __name__ == "__main__":
    with sync_playwright() as pw, launch_browser(pw.chromium) as browser, disposable_server() as (url, password):
        check_booking(browser.new_page(viewport={"width": 1280, "height": 900}), url, password)
