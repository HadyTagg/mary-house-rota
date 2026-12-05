"""Check the Leave and Payroll routes for the same full-day and part-day absence."""
from playwright.sync_api import expect, sync_playwright
from findings import act, commit, disposable_server, launch_browser
from review13 import iso, with_accounts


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
    for text in ["13.5 h recorded leave","07:30–21:00","Family holiday","Mon 30 Nov"]:
        expect(drawer).to_contain_text(text)
    expect(drawer.locator("input,select,textarea")).to_have_count(0)
    drawer.get_by_role("button",name="Amend recorded leave").click()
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
    for text in ["6.75 h recorded leave","Leave taken · 14:15–21:00","Family holiday"]:
        expect(drawer).to_contain_text(text)
    drawer.get_by_role("button",name="Amend early departure").click()
    expect(drawer.locator("#leftTime")).to_have_value("14:15")
    expect(drawer.locator("#leaveCat")).to_have_value("Annual leave")
    act(manager,"close")
    state=request(page,"rota")
    record=next(a for a in state["ledger"]["actuals"] if a["id"]==shift["id"])
    assert record["minutes"]==405 and record["absence"]["minutes"]==405
    assert len(state["ledger"]["bookings"])==1
    person=shift["person"]
    late=request(page,"shift",dict(person=person,day=8,kind="Late",parts=[[840,1260]]))
    decision("session",people=[person],day=9,title="Moving safely",mode="timed",start=600,end=660,context="auto")
    navigate(page,"/payroll?week=0")
    manager.locator("#payPerson").select_option(person)
    original_period=manager.locator(".period-dates").inner_text()
    def current_tab(name):
        expect(manager.locator(f'.tab[data-action="{name}"]')).to_have_attribute("aria-pressed","true")
    def back():
        act(manager,"returnPayroll")
        current_tab("payroll")
        expect(manager.locator("#payPerson")).to_have_value(person)
        expect(manager.locator(".period-dates")).to_have_text(original_period)

    def day_reads():
        return [r["id"] for r in request(page,"audit",dict(action="View day",export=True))["rows"]]

    previous_reads=day_reads()
    manager.locator(f'[data-paycredit="{shift["id"]}"]').click()
    current_tab("payroll")
    expect(drawer.locator("select,input[type=time],textarea")).to_have_count(0)
    example = drawer.locator("details").filter(has_text="Short-notice cover example")
    example.locator("summary").click()
    expect(example.get_by_text("7 care hours and 1 exceptional paid hour", exact=False)).to_be_visible()
    expect(example.get_by_text("set the actual finish to 22:00", exact=False)).to_be_visible()
    expect(drawer.locator("#extraReason")).to_be_empty()
    example.locator("summary").click()
    drawer.locator("#extraPaid").fill("1")
    drawer.locator("#extraReason").fill("Approved additional hour")
    commit(manager)
    state=request(page,"rota")
    assert day_reads()==previous_reads
    assert record==next(a for a in state["ledger"]["actuals"] if a["id"]==shift["id"])
    line=manager.locator(".dayline").filter(has=manager.locator(f'[data-payleave="{shift["id"]}"]'))
    expect(line).to_contain_text("Exceptional paid credit 1 h")
    line.get_by_role("button",name="Open in Leave").click()
    current_tab("leave")
    drawer.get_by_role("button",name="Amend early departure").click()
    drawer.locator("#leftTime").fill("15:00")
    drawer.locator("#departureReason").fill("Confirmed departure time")
    commit(manager)
    back()
    expect(line).to_contain_text("Annual leave 6 h")
    expect(line).to_contain_text("Exceptional paid credit 1 h")

    manager.locator(f'[data-actual="{late["id"]}"]').click()
    current_tab("rota")
    expect(drawer.locator("#extraPaid,#category")).to_have_count(0)
    start_box = drawer.locator("#actStart").bounding_box()
    finish_box = drawer.locator("#actEnd").bounding_box()
    assert abs(start_box["y"] - finish_box["y"]) < 1
    drawer.locator("#actStart").fill("14:30")
    drawer.locator("#actEnd").fill("21:00")
    drawer.locator("#adjustReason").fill("Late start")
    commit(manager)
    back()
    expect(manager.locator(".dayline").filter(has=manager.locator(f'[data-actual="{late["id"]}"]'))).to_contain_text("6.5 h")
    manager.locator("#pendingTraining summary").click()
    manager.locator("[data-paytraining]").click()
    current_tab("training")
    expect(drawer.locator("#attMode")).to_be_visible()
    expect(drawer.locator("[data-deletesession],[data-editsession]")).to_have_count(0)
    drawer.locator("#attMode").select_option("full")
    commit(manager)
    back()
    expect(manager.locator("#pendingTraining")).to_have_count(0)
    state=request(page,"rota")
    assert len(state["ledger"]["bookings"])==1
    assert len([a for a in state["ledger"]["actuals"] if a["id"]==shift["id"]])==1
    # Work and pay belong to Sunday. The leave booking must open on Monday.
    night=request(page,"shift",dict(person="MH003",day=13,kind="Night",parts=[[1230,480]]))
    decision("booking",person=night["person"],category="Annual leave",
             rows=[dict(shift=night["id"],day=13,start=120,end=180,useDutyTimes=True)])
    navigate(page,"/payroll?week=1")
    manager.locator("#payPerson").select_option(night["person"])
    pay_leave=manager.locator(f'[data-payleave="{night["id"]}"]')
    expect(manager.locator(".dayline").filter(has=pay_leave)).to_contain_text("Annual leave 1 h")
    pay_leave.click()
    current_tab("leave")
    expect(manager.locator("#jumpWeek")).to_have_value(iso(14))
    expect(drawer.get_by_role("heading",name="Amend annual leave")).to_be_visible()
    act(manager,"close")
    expect(manager.get_by_text("Mon 14 Dec · 1 h",exact=True)).to_be_visible()
    act(manager,"returnPayroll")
    expect(manager.locator("#payPerson")).to_have_value(night["person"])
    expect(manager.locator("#jumpWeek")).to_have_value(iso(7))
    expect(pay_leave).to_have_count(1)
    print("PASS exceptional pay audit, cross-week leave routing, attendance corrections and return to the same handover",flush=True)


if __name__=="__main__":
    with sync_playwright() as pw, launch_browser(pw.chromium) as browser, disposable_server() as (url,password):
        with_accounts(browser,url,password,run)
