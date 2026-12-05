"""Exercise weekday scopes and consecutive limits through both sides of the planner."""
from datetime import date, datetime
from zoneinfo import ZoneInfo
from playwright.sync_api import expect, sync_playwright
from findings import act, commit, disposable_server, launch_browser, tab
from review13 import iso, next_future_week, with_accounts


def run(page, view, signer, other, reader, staff, navigate, request, decision):
    person = "MH001"
    week = next_future_week()
    monday = week * 7
    for day in [monday+5, monday+7]:
        request(page, "shift", dict(person=person, day=day, kind="Early", parts=[[450,870]]))

    def agreements():
        navigate(page, f"/manager?week={week}")
        tab(view, "staff")
        expect(view.locator("#staffRows").get_by_role("button",name="Agreements",exact=True)).to_have_count(0)
        view.locator(f'[data-profile="{person}"]').click()
        view.get_by_role("button",name="Flexible working agreements").click()

    agreements()
    view.locator("[data-agreement]").click()
    any_day = view.get_by_role("radio", name="Any day", exact=True)
    working = view.get_by_role("radio", name="Limit shifts to the selected days")
    special = view.get_by_role("radio", name="Apply this rule only on these days")
    expect(any_day).to_be_checked()
    expect(view.locator("#agreementDaySelection")).to_be_hidden()
    expect(view.locator("#agreeStart")).to_be_hidden()
    expect(view.locator("#agreeLimit")).to_be_hidden()
    expect(view.locator("#agreeNotes")).to_be_hidden()
    working.check()
    view.locator("#agreeTo").fill(iso(monday+20))
    for box in view.locator('[name="ad"]').all():
        box.set_checked(box.get_attribute("value") == "0")
    view.locator("#reviewAgreement").click()
    expect(view.locator("#agreementReview")).to_contain_text("Saturday is outside the agreed days")
    any_day.check()
    view.locator("#reviewAgreement").click()
    expect(view.locator("#agreementReview")).to_contain_text("No existing shifts conflict")
    special.check()
    expect(view.get_by_role("checkbox",name="Mon",exact=True)).to_be_checked()
    view.locator("#reviewAgreement").click()
    expect(view.locator("#agreementReview")).to_contain_text("No existing shifts conflict")
    view.get_by_text("Weekly and consecutive limits",exact=True).click()
    view.locator("#agreeConsecutive").fill("2")
    view.locator("#agreeLimit").fill("20.67")
    view.get_by_text("Private notes",exact=True).click()
    view.locator("#agreeNotes").fill("Private fictional arrangement")
    # Review uses unsaved rules, and stale results clear when the limit changes.
    view.locator("#agreeConsecutive").fill("1")
    view.locator("#reviewAgreement").click()
    expect(view.locator("#agreementReview")).to_contain_text("No existing shifts conflict")
    view.locator("#agreeConsecutive").fill("2")
    expect(view.locator("#agreementReview")).to_be_empty()
    act(view,"commitDecision")
    expect(view.get_by_role("button",name="Add agreement")).to_be_visible()

    def sunday():
        navigate(page, f"/manager?week={week}")
        view.locator(f'[data-new="{person},{monday+6}"]').click()
        return view.locator('[data-quick="Early"]')

    choice = sunday()
    expect(choice).to_have_attribute("data-review-kind","Early")
    expect(choice.locator("small")).to_have_text("Outside agreement")
    choice.click()
    expect(view.locator("#impact")).to_contain_text("3 consecutive shifts")
    agreements()
    expect(view.locator("#drawer .listitem")).to_contain_text("Applies on Mon")
    expect(view.locator("#drawer .listitem")).to_contain_text("2 consecutive shifts maximum")
    expect(view.locator(".agreement-card")).to_contain_text("Weekly limits on selected days")
    expect(view.locator(".agreement-notes p")).to_be_hidden()
    view.locator(".agreement-notes summary").click()
    expect(view.locator(".agreement-notes p")).to_have_text("Private fictional arrangement")
    view.get_by_role("button",name="Delete",exact=True).click()
    expect(view.locator("#drawer")).to_contain_text("Firm restriction")
    expect(view.locator("#drawer")).to_contain_text("Applies on Mon")
    view.get_by_role("button",name="Cancel",exact=True).click()
    expect(view.locator("#drawer .listitem")).to_have_count(1)
    view.get_by_role("button",name="Edit",exact=True).click()
    expect(special).to_be_checked()
    expect(view.locator("#agreeStart")).to_be_hidden()
    expect(view.locator("#agreeNotes")).to_be_visible()
    expect(view.locator("#agreeLimit")).to_be_visible()
    expect(view.locator("#agreeConsecutive")).to_have_value("2")
    expect(view.locator("#agreeLimit")).to_have_value("20.67")
    view.locator("#firm").select_option("prefer")
    expect(view.get_by_role("radio", name="Prefer shifts on the selected days")).to_be_visible()
    act(view,"commitDecision")
    expect(view.get_by_role("button",name="Add agreement")).to_be_visible()
    choice = sunday()
    expect(choice).to_be_enabled()
    expect(choice).to_contain_text("3 consecutive shifts")
    choice.click()
    expect(view.locator("#drawer")).to_be_hidden()
    agreements()
    view.get_by_role("button",name="Edit",exact=True).click()
    view.locator("#reviewAgreement").click()
    expect(view.locator("#agreementReview")).to_contain_text("3 consecutive shifts")
    navigate(page, f"/manager?week={week}")
    act(view, "publish")
    expect(view.locator("#drawer")).to_contain_text("3 consecutive shifts")
    view.locator("#pubReason").fill("Check agreed preference")
    commit(view)
    navigate(reader, f"/planner?week={week}")
    expect(staff.locator(".personrow").first).to_be_visible()
    issued = request(reader, f"planner?week={week}&layout=compact")
    assert issued["published"]
    assert "Private fictional arrangement" not in str(issued)
    assert "maxConsecutive" not in str(issued)

    # Another manager edits this preference while the confirmation is open.
    agreements()
    view.get_by_role("button",name="Delete",exact=True).click()
    agreement = request(page,"rota")["ledger"]["agreements"][0]
    rev = request(signer,"rota")["ledger"]["rev"]
    request(signer,"decision",{**agreement,"rev":rev,"type":"agreement","maxConsecutive":4})
    view.get_by_role("button",name="Delete agreement",exact=True).click()
    expect(view.locator("#drawer .listitem")).to_contain_text("4 consecutive shifts maximum")
    request(reader,"decision",dict(type="deleteAgreement",id=agreement["id"],person=person,rev=rev+1),403)
    view.get_by_role("button",name="Delete",exact=True).click()
    expect(view.locator("#drawer")).to_contain_text("4 consecutive shifts maximum")
    view.get_by_role("button",name="Delete agreement",exact=True).click()
    expect(view.locator("#drawer")).to_contain_text("No flexible working agreements recorded")
    agreements()
    expect(view.locator("#drawer .listitem")).to_have_count(0)
    assert request(reader, f"planner?week={week}&layout=compact") == issued
    rows = request(page,"audit",dict(export=True,record=agreement["id"]))["rows"]
    assert any(e["action"] == "deleteAgreement" and e["outcome"] == "completed" for e in rows)

    today = (datetime.now(ZoneInfo("Europe/London")).date() - date.fromisoformat(iso(0))).days
    for first, last, firm in [(-1, 0, True), (0, 2, False), (1, 8, True), (-9, -1, True)]:
        decision("agreement", person=person, **{"from": today+first, "to": today+last}, firm=firm,
                 days=list(range(7)), kinds=["Early"], start=None, end=None, limit=None, maxShifts=None, notes="")
    agreements()
    groups = view.locator(".agreement-group")
    expect(groups.locator("summary")).to_have_text(["Active now 2", "Upcoming 1", "Ended 1"])
    expect(groups.first.locator(".listitem strong")).to_have_text(["Firm restriction", "Preference"])
    expect(groups.nth(1).get_by_role("button", name="Edit")).to_be_visible()
    expect(groups.last.get_by_role("button", name="Edit", include_hidden=True)).to_be_hidden()
    groups.last.locator("summary").click()
    groups.last.get_by_role("button", name="Edit").click()
    expect(view.locator("#agreeTo")).to_have_value(iso(today-1))


if __name__ == "__main__":
    with sync_playwright() as pw, launch_browser(pw.chromium) as browser, disposable_server() as (url, password):
        with_accounts(browser, url, password, run)
