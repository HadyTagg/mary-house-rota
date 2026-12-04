"""Check the Leave and Payroll routes for the same full-day and part-day absence."""
from playwright.sync_api import expect, sync_playwright
from findings import act, commit, disposable_server, launch_browser
from review13 import with_accounts


def run(page, manager, signer, other, reader, staff, navigate, request, decision):
    shift = request(page, "shift", dict(person="MH001", day=0, kind="Long day", parts=[[450,1260]]))
    decision("actual", id=shift["id"], category="Annual leave", minutes=810,
             absenceReason="Family holiday", reason="Confirmed full-day leave")
    decision("booking", person="MH002", category="Annual leave", rows=[dict(day=1,leave=120)])
    navigate(page, "/leave?week=0")
    drawer = manager.locator("#drawer")
    details = manager.get_by_role("button", name="View recorded leave")
    booking = manager.get_by_role("button", name="Amend booking")
    expect(manager.get_by_text("Adjust recorded hours")).to_have_count(0)
    booking.click()
    expect(drawer.get_by_role("heading", name="Amend annual leave")).to_be_visible()
    act(manager,"close")
    details.click()
    expect(drawer.get_by_role("heading",name="Annual leave")).to_be_visible()
    for text in ["13.5 h recorded in Payroll","07:30–21:00","Family holiday","Mon 30 Nov"]:
        expect(drawer).to_contain_text(text)
    expect(drawer.locator("input,select,textarea")).to_have_count(0)
    drawer.get_by_role("button",name="Correct payroll record").click()
    expect(drawer.locator("#actStart")).to_be_hidden()
    expect(drawer.locator("#noWorkRow")).to_be_hidden()
    expect(drawer.locator("#actualPremium")).to_be_hidden()
    expect(drawer.locator("#extraPaid")).to_be_hidden()
    expect(drawer.locator("#actualHours")).to_have_value("13.5")
    drawer.get_by_role("button",name="Change to part-shift leave").click()
    expect(drawer.locator("#leaveCat")).to_have_value("Annual leave")
    expect(drawer.locator("#departureDay")).to_have_count(0)
    drawer.locator("#leftTime").fill("14:15")
    expect(drawer.locator("#departureImpact")).to_contain_text("6.75 h worked · 6.75 h annual leave")
    drawer.locator("#leftTime").fill("")
    expect(drawer.locator("#departureImpact")).to_have_text("Enter the time the person left.")
    drawer.locator("#leftTime").fill("14:15")
    drawer.locator("#departureReason").fill("Worked until the afternoon")
    commit(manager)
    details.click()
    for text in ["6.75 h recorded in Payroll","Leave taken · 14:15–21:00","Family holiday"]:
        expect(drawer).to_contain_text(text)
    drawer.get_by_role("button",name="Amend early departure").click()
    expect(drawer.locator("#leftTime")).to_have_value("14:15")
    expect(drawer.locator("#leaveCat")).to_have_value("Annual leave")
    act(manager,"close")
    state=request(page,"rota")
    record=next(a for a in state["ledger"]["actuals"] if a["id"]==shift["id"])
    assert record["minutes"]==405 and record["absence"]["minutes"]==405
    assert len(state["ledger"]["bookings"])==1
    print("PASS full and partial annual leave, separate booking editor, retained reason and matching payroll hours",flush=True)


if __name__=="__main__":
    with sync_playwright() as pw, launch_browser(pw.chromium) as browser, disposable_server() as (url,password):
        with_accounts(browser,url,password,run)
