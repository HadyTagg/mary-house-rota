"""Review a blocked allocation in place and publish the explicitly approved shift."""
from playwright.sync_api import expect, sync_playwright
from findings import act, commit, disposable_server, launch_browser
from review13 import next_future_week, with_accounts


def run(page, v, signer, other, reader, staff, navigate, request, decision):
    week = next_future_week()
    day = week * 7
    person = "MH001"
    decision("agreement", person=person, **{"from":day, "to":day+20},
             days=list(range(7)), kinds=["Late"], firm=True, start=540, end=None,
             limit=None, maxShifts=None, notes="Private arrangement")
    navigate(page, f"/manager?week={week}")
    v.locator(f'[data-new="{person},{day}"]').click()
    for kind in ["Early", "Long day", "Night"]:
        choice = v.locator(f'[data-quick="{kind}"]')
        expect(choice.locator("strong")).to_have_text(kind)
        expect(choice.locator("small")).to_have_text("Outside agreement")
    expect(v.locator('[data-quick="Late"] strong')).to_have_text("Add late")
    early = v.locator('[data-quick="Early"]')
    expect(early.locator("span")).to_have_text("07:30–14:30")
    expect(early).to_have_accessible_name("Early 07:30–14:30 Outside agreement")
    early.focus()
    early.press("Enter")
    expect(v.locator("#impact")).to_contain_text("Early shifts are outside")
    expect(v.locator("#impact")).to_contain_text("earliest start is 09:00")
    v.locator("#overrideFirm").check()
    v.get_by_role("button",name="Override and save shift").click()
    expect(v.locator("#error")).to_contain_text("Enter an override reason")
    v.locator("#exceptionReason").fill("One additional duty agreed privately")
    act(v,"save")
    expect(v.locator("#drawer")).to_be_hidden()
    state = request(page,"rota")
    saved = state["ledger"]["agreementOverrides"]
    assert len(saved) == 1 and saved[0]["actor"] == "rowan.ellis"
    v.locator(f'[data-edit="{saved[0]["shift"]}"]').first.click()
    v.get_by_text("Override history", exact=True).click()
    expect(v.locator("#drawer")).to_contain_text(saved[0]["reason"])
    expect(v.locator("#impact")).to_contain_text("Manager override")
    v.get_by_role("button", name="Close panel").click()
    act(v,"publish")
    expect(v.locator("#drawer")).to_contain_text("Manager override")
    v.locator("#pubReason").fill("Reviewed weekly cover")
    commit(v)
    issued = request(reader,f"planner?week={week}&layout=compact")
    assert issued["published"] and "Early" in str(issued)
    assert saved[0]["reason"] not in str(issued) and "Private arrangement" not in str(issued)
    v.locator(f'[data-edit="{saved[0]["shift"]}"]').first.click()
    v.get_by_text("Override history",exact=True).click()
    v.get_by_role("button",name="Withdraw override").click()
    expect(v.get_by_role("button",name="Withdraw override and remove shift")).to_be_visible()
    expect(v.locator("#drawer")).to_contain_text("Cover after deletion")
    expect(v.locator("#drawer")).to_contain_text("Care hours removed")
    v.get_by_role("button",name="Cancel",exact=True).click()
    assert request(page,"rota")["ledger"]["agreementOverrides"][0]["status"] == "Approved"
    v.locator(f'[data-edit="{saved[0]["shift"]}"]').first.click()
    v.get_by_text("Override history",exact=True).click()
    v.get_by_role("button",name="Withdraw override").click()
    commit(v)
    expect(v.locator("#toast")).to_have_text("Override withdrawn and shift removed")
    assert not any(s["id"] == saved[0]["shift"] for s in request(page,"rota")["shifts"])
    assert request(reader,f"planner?week={week}&layout=compact") == issued
    v.locator(f'[data-new="{person},{day}"]').click()
    v.locator('[data-quick="Early"]').click()
    v.locator("#overrideFirm").check()
    v.locator("#exceptionReason").fill("Reconfirmed with staff")
    act(v,"save")
    expect(v.locator("#drawer")).to_be_hidden()
    # A later change to the agreement requires review from the publish panel.
    decision("agreement", **{**state["ledger"]["agreements"][0], "end": 800})
    navigate(page, f"/manager?week={week}")
    act(v,"publish")
    v.get_by_role("button",name="Review shift").click()
    expect(v.locator("#overrideFirm")).to_be_visible()
    expect(v.locator("#overrideFirm")).not_to_be_checked()
    # The same assignment becomes valid after the agreement ends.
    decision("deleteAgreement",id=state["ledger"]["agreements"][0]["id"],person=person)
    navigate(page, f"/manager?week={week}")
    shift_id=request(page,"rota")["shifts"][0]["id"]
    v.locator(f'[data-edit="{shift_id}"]').first.click()
    v.get_by_text("Override history",exact=True).click()
    v.get_by_role("button",name="Withdraw override").click()
    expect(v.locator("#drawer")).to_contain_text("can stay assigned")
    commit(v)
    expect(v.locator("#toast")).to_have_text("Override withdrawn. Shift kept.")
    assert any(s["id"] == shift_id for s in request(page,"rota")["shifts"])



if __name__ == "__main__":
    with sync_playwright() as pw, launch_browser(pw.chromium) as browser, disposable_server() as (url, password):
        with_accounts(browser, url, password, run)
