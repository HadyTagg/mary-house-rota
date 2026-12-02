"""Corrected Split departure against a signed neighbouring handover."""
from tab_controls import tab_control
import json
import sys
from pathlib import Path
from playwright.sync_api import expect, sync_playwright
from findings import act, commit, disposable_server, launch_browser, tab
from handover_pdf import assert_pdf_week, prepare_print, printed
from review13 import iso, with_accounts
from review15 import audit_events


def checks(page, view, signer, other, reader, staff, navigate, request, decision):
    pid = "MH033"
    parts = [[1230, 1410], [60, 480]]
    save = view.locator('[data-action="commitDecision"]')

    def state():
        return request(page, "rota")

    def pay(person, host=page, screen=view):
        navigate(host, "/manager?week=8")
        expect(screen.locator(".personrow").first).to_be_visible()
        tab(screen, "payroll")
        screen.locator("#payPerson").select_option(person)

    def adjust(shift):
        pay(shift["person"])
        view.locator(f'[data-actual="{shift["id"]}"]').click()

    def locked():
        expect(view.locator("#decisionError")).to_contain_text("1 Feb 2027")
        expect(view.locator("#decisionError")).to_contain_text("28 Feb 2027")
        expect(view.locator("#decisionError")).to_contain_text("Unlock")
        expect(save).to_be_disabled()

    def pdf(version, week, care, sick):
        pay(pid)
        tab_control(view, "handoverChoice").select_option(version)
        prepare_print(view)
        act(view, "printPay")
        assert_pdf_week(printed(page, view), week, {1:care+sick, 4:care, 9:sick})

    decision("payrollWindow", start=5, length=4)
    shift = request(page, "shift", dict(person=pid, day=61, kind="Split", parts=parts))
    control = request(page, "shift", dict(person="MH034", day=60, kind="Early", parts=[[450,870]]))
    decision("actual", id=shift["id"], category="Care worked", actualDay=62, parts=parts, minutes=600, reason="Fictional duty correction")
    adjust(shift)
    view.locator("[data-departure]").click()
    expect(view.locator("#departureDay")).to_have_value("63")
    view.locator("#leftTime").fill("04:00")
    view.locator("#departureReason").fill("Private fictional departure")
    expect(save).to_be_enabled()

    # The first manager still has January's departure open as a second manager signs February.
    decision("payrollWindow", start=9, length=4)
    pay(pid, signer, other)
    act(other, "closePay")
    commit(other)
    frozen = state()["ledger"]["closed"]
    signed = state()
    act(view, "commitDecision")
    before = "--before" in sys.argv
    if before:
        expect(view.locator("#decisionError")).to_contain_text("Another manager")
        expect(save).to_be_enabled()
    else:
        locked()
    assert state() == signed

    decision("payrollWindow", start=5, length=4)
    adjust(shift)
    locked()
    view.locator("[data-departure]").click()
    expect(view.locator("#departureReason")).to_have_value("")
    if before:
        expect(view.locator("#departureImpact")).to_contain_text("01/02/2027")
        expect(save).to_be_enabled()
        print("Reproduced corrected Monday departure: Adjust locked, departure warned about 1–28 February but offered Save; stale form allowed another attempt.", flush=True)
        return
    locked()
    protected = state()
    refusal = decision("departure", 422, id=shift["id"], absenceDay=63, finish=240,
                       category="Sick leave", worked=360, leave=240, reason="Private fictional departure")
    assert "01/02/2027" in refusal["error"] and state() == protected

    rows = audit_events(page, view, navigate, request, "departure", pid, "blocked", "rowan.ellis",
                        shift["id"], first=iso(63), last=iso(63))
    details = {entry["id"]:entry for entry in map(json.loads, view.locator(".audit-row pre").all_text_contents())}
    assert {r["explanation"] for r in rows} == {"Stale revision", "Payroll locked"}
    for row in rows:
        event = details[row["id"]]
        assert event["record"] == row["record"] == shift["id"]
        assert event["people"] == [pid] and event["actor"]["username"] == "rowan.ellis"
        assert event["spans"] == json.loads(row["spans"]) == [[61,63]]
        assert event["explanation"] == row["explanation"]
    assert "Private fictional departure" not in str(rows)+str(details)
    assert not request(page,"audit",dict(action="departure",person=pid,q=shift["id"],outcome="blocked",first=iso(64),last=iso(64)))["rows"]

    # The same signed period leaves an unrelated January departure editable.
    adjust(control)
    view.locator("[data-departure]").click()
    view.locator("#leftTime").fill("12:00")
    view.locator("#departureReason").fill("Fictional open-period departure")
    commit(view)

    pay(pid,signer,other)
    tab_control(other, "handoverChoice").select_option("13/1")
    act(other, "unlockPay")
    other.locator("#unlockReason").fill("Authorised fictional correction")
    commit(other)
    adjust(shift)
    view.locator("[data-departure]").click()
    view.locator("#leftTime").fill("04:00")
    expect(view.locator("#workedCredit")).to_have_value("6")
    expect(view.locator("#leaveCredit")).to_have_value("4")
    view.locator("#departureReason").fill("Fictional early departure")
    commit(view)
    pay(pid)
    act(view, "closePay")
    commit(view)
    pdf("9/1", 3, 6, 4)
    pdf("13/1", 0, 0, 0)
    assert frozen in state()["ledger"]["periods"]
    print("PASS locked and stale Monday departure, matching dated audit detail/CSV, editable control, authorised unlock, 6 care + 4 sick in January and unchanged February version", flush=True)


if __name__ == "__main__":
    with sync_playwright() as playwright, launch_browser(playwright.chromium) as browser:
        if sys.argv[1] == "--postgres":
            with disposable_server() as (url, password):
                with_accounts(browser, url, password, checks)
        else:
            with_accounts(browser, Path(sys.argv[1]).resolve().as_uri(), None, checks)
