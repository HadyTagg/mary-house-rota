"""Trace a dated Night target across two weeks and two managers."""
from playwright.sync_api import expect, sync_playwright
from findings import act, disposable_server, launch_browser, tab
from review13 import with_accounts


def run(page, view, second, other, reader, staff, navigate, request, decision):
    role = "Registered nurse"
    for day, need in [(13, 1), (14, 2), (15, 0)]:
        decision("target", day=day, band="Night", counts={role: need})
    for day, person in [(13, "MH001"), (14, "MH001"), (14, "MH002")]:
        request(page, "shift", dict(day=day, person=person, kind="Night", parts=[[1230, 480]]))

    navigate(page, "/overview?week=1")
    sunday = view.locator('[data-cover-band="Night"][data-cover-index="6"]')
    expect(sunday).to_have_text("Short")
    sunday.click()
    edit = view.get_by_role("button", name="Edit Shift Staffing Targets · Mon 14 Dec")
    edit.click()
    expect(view.locator("#targetDay")).to_have_value("2026-12-14")
    expect(view.get_by_role("spinbutton", name="Registered Nurse", exact=True)).to_have_value("2")
    act(view, "close")
    tab(view, "rota")
    expect(view.locator(".scroller [data-gap]")).to_have_count(0)
    view.locator('.metric[data-action="checks"]').click()
    gap = view.locator(".issue-card").filter(has_text="00:00–08:00")
    expect(gap).to_contain_text("1 of 2 in cover")
    gap.get_by_role("button",name="Add cover").click()
    expect(view.locator("#when")).to_have_value("2026-12-14")
    expect(view.locator("#start0")).to_have_value("00:00")
    expect(view.locator("#end0")).to_have_value("08:00")
    act(view, "close")

    navigate(page, "/overview?week=2")
    expect(view.locator('[data-cover-band="Night"]').first).to_have_text("Met")
    carry = view.get_by_role("button", name="View Mon 14 Dec gaps carried over from Sun 13 Dec")
    carry.click()
    expect(view.locator("#drawer .issue-card")).to_contain_text("00:00–08:00")
    act(view, "close")
    tab(view, "checks")
    expect(view.locator("#content .issue-card")).to_have_count(1)
    # Another manager fills the missing hours. Returning to the planner must
    # update Staffing checks and the weekly gap total from the same saved rota.
    request(second, "shift", dict(day=14, person="MH003", kind="Night", parts=[[0, 480]]))
    tab(view, "rota")
    expect(view.locator('.metric[data-action="checks"] .metric-value')).to_have_text("0")
    expect(view.locator(".gaprow")).to_have_count(0)
    tab(view, "overview")
    expect(carry).to_have_count(0)
    expect(view.locator('[data-cover-band="Night"]').first).to_have_text("Met")
    tab(view, "checks")
    expect(view.locator("#content")).to_contain_text("No current staffing gaps")

    def change_monday_target(need):
        revision=request(second, "rota")["ledger"]["rev"]
        request(second, "decision", dict(type="target", rev=revision, day=14, band="Night", counts={role: need}))

    change_monday_target(3)
    tab(view, "rota")
    expect(view.locator('.metric[data-action="checks"] .metric-value')).to_have_text("2")
    expect(view.locator(".scroller [data-gap]")).to_have_count(0)
    tab(view, "overview")
    expect(view.locator('[data-cover-band="Night"]').first).to_have_text("Short")
    expect(carry).to_be_visible()
    tab(view, "checks")
    expect(view.locator("#content .issue-card").filter(has_text="2 of 3 in cover")).to_have_count(2)
    change_monday_target(0)
    tab(view, "rota")
    expect(view.locator('.metric[data-action="checks"] .metric-value')).to_have_text("0")
    expect(view.locator(".gaprow")).to_have_count(0)
    tab(view, "overview")
    expect(view.locator('[data-cover-band="Night"]').first).to_have_text("No target")
    expect(carry).to_have_count(0)


if __name__ == "__main__":
    with sync_playwright() as pw, launch_browser(pw.chromium) as browser, disposable_server() as (url, password):
        with_accounts(browser, url, password, run, fixed_time="2026-12-14T01:00:00Z")
