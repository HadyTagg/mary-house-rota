"""A deleted Late duty belongs in Open cover, even when the handover is fully staffed."""
from playwright.sync_api import expect, sync_playwright

from findings import act, commit, disposable_server, launch_browser
from review13 import iso, next_future_week, with_accounts


def run(page, manager, signer, other, reader, staff, navigate, request, decision):
    week = next_future_week()
    day = week * 7
    for band in ["Early", "Late"]:
        decision("target", day=day, band=band, counts={"Registered nurse": 1})
        decision("target", day=day + 1, band=band, counts={"Registered nurse": 0})
    early = request(page, "shift", dict(person="MH001", day=day, kind="Early", parts=[[450, 870]]))
    late = request(page, "shift", dict(person="MH002", day=day, kind="Late", parts=[[840, 1260]]))
    navigate(page, f"/manager?week={week}")
    open_cover = manager.get_by_role("row").filter(has=manager.get_by_role("rowheader", name="Open cover"))
    late_button = manager.locator(f'[data-edit="{late["id"]}"]')
    expect(late_button).to_be_visible()
    expect(open_cover).to_have_count(0)
    for offset, message in [(0,"All staffing targets met."),(1,"No staffing targets apply on this date.")]:
        manager.locator(f'thead [data-day="{day+offset}"]').click()
        expect(manager.locator("#drawer")).to_contain_text(message)
        act(manager,"close")
    late_button.click()
    manager.locator("[data-withdraw]").click()
    manager.locator("#withdrawReason").fill("Fictional change to the Late rota")
    commit(manager)

    cell = open_cover.locator("td").first
    late_gap = cell.locator(".planner-card").filter(has_text="Late · 14:30–21:00")
    expect(late_gap).to_have_count(1)
    early_card = manager.locator(f'[data-edit="{early["id"]}"]').locator("..")
    expect(early_card).not_to_contain_text("Cover gap")
    expect(early_card.locator('[data-card-icon="alert"]')).to_have_count(0)
    late_gap.locator("[data-gap]").press("Enter")
    expect(manager.locator("#kind")).to_have_value("Late")
    expect(manager.locator("#start0")).to_have_value("14:30")
    expect(manager.locator("#end0")).to_have_value("21:00")
    act(manager, "close")

    # Training stays on the duty. The resulting shortage belongs in Open cover.
    session = decision("session", day=day, title="Morning training", mode="timed", context="auto",
             start=540, end=600, people=["MH001"])["session"]
    navigate(page, f"/manager?week={week}")
    expect(cell.locator(".planner-card")).to_have_count(2)
    early_gap = cell.locator(".planner-card").filter(has_text="Early · 09:00–10:00")
    expect(early_gap.locator(".card-title")).to_have_text("1 short · Registered Nurse")
    early_gap.locator("summary").click()
    detail = early_gap.locator(".detail-section").filter(has_text="Training affects cover")
    expect(detail).to_contain_text("09:00–10:00")
    name = next(p["name"] for p in request(page,"rota")["people"] if p["id"]=="MH001")
    expect(detail).to_contain_text(name)
    expect(early_card.get_by_role("img",name="Training affects cover",exact=False)).to_be_visible()
    expect(early_card.locator("[data-warning]")).to_have_count(0)
    expect(early_card).not_to_contain_text("Cover gap")
    early_gap.locator("[data-gap]").click()
    expect(manager.locator("#kind")).to_have_value("Early")
    expect(manager.locator("#start0")).to_have_value("09:00")
    expect(manager.locator("#end0")).to_have_value("10:00")
    expect(manager.locator('#who option[value="MH001"]')).to_have_count(0)
    act(manager,"close")
    expect(early_card).not_to_contain_text("Late · 14:30–21:00")

    request(page, "shift", dict(person="MH002", day=day, kind="Late", parts=[[840, 1260]]))
    navigate(page, f"/manager?week={week}")
    expect(cell.locator(".planner-card")).to_have_count(1)
    expect(cell).to_contain_text("Early · 09:00–10:00")
    expect(late_gap).to_have_count(0)

    decision("attendance", session=session, person="MH001", attendanceMode="leftSick",
             attendStart=555, attendEnd=585)
    navigate(page, f"/manager?week={week}")
    early_gap.locator("summary").click()
    expect(detail).to_contain_text("09:15–09:45")
    absent = early_gap.locator(".detail-section").filter(has_text="Absent from training")
    expect(absent).to_contain_text("09:00–09:15")
    expect(absent).to_contain_text("09:45–10:00")

    # The Sunday card fills only the Monday morning portion of the Night.
    monday = day + 7
    for band, role in [("Night","Registered nurse"), ("Daily","Chef")]:
        decision("target", day=monday, band=band, counts={role:1})
    navigate(page, f"/manager?week={week}")
    manager.locator('.gaprow [data-gap]').filter(has_text="00:00–08:00").click()
    expect(manager.locator("#when")).to_have_value(iso(monday))
    expect(manager.locator("#start0")).to_have_value("00:00")
    expect(manager.locator("#end0")).to_have_value("08:00")
    candidates = manager.locator("#who option").evaluate_all("xs => xs.map(x => x.value)")
    nurses = {p["id"] for p in request(page,"rota")["people"] if p["role"]=="Registered nurse"}
    assert len(candidates)>1 and set(candidates)<=nurses, candidates
    act(manager,"save")
    expect(manager.locator("#drawer")).to_be_hidden()
    navigate(page, f"/checks?week={week+1}")
    expect(manager.locator(".issue-card").filter(has_text="Chef needed").first).to_be_visible()
    expect(manager.locator(".issue-card").filter(has_text="From").filter(has_text="00:00–08:00")).to_have_count(0)
    navigate(page, f"/manager?week={week+1}")
    manager.locator(".gaprow [data-gap]").filter(has_text="Daily cover").first.click()
    expect(manager.locator("#when")).to_have_value(iso(monday))
    expect(manager.locator("#kind")).to_have_value("Custom")
    chefs={p["id"] for p in request(page,"rota")["people"] if p["role"]=="Chef"}
    assert set(manager.locator("#who option").evaluate_all("xs => xs.map(x => x.value)"))==chefs
    act(manager,"close")

    # The overnight duty starts in signed payroll, but new Monday cover belongs to the open period.
    cutoff = week+5
    decision("payrollWindow",start=week+1,length=4)
    decision("close",start=week+1,weeks=cutoff)
    navigate(page, f"/manager?week={cutoff-1}")
    manager.locator(".gaprow [data-gap]").filter(has_text="Daily cover").first.click()
    expect(manager.locator("#drawer")).to_contain_text("Payroll locked")
    expect(manager.locator("#drawer #who")).to_have_count(0)
    navigate(page, f"/checks?week={cutoff-1}")
    expect(manager.locator(".issue-card").first).to_be_visible()
    expect(manager.locator(".issue-card button[data-gap]")).to_have_count(0)
    navigate(page, f"/checks?week={cutoff}")
    carry = manager.locator(".issue-card").filter(has_text="From").filter(has_text="00:00–08:00")
    carry.get_by_role("button",name="Add cover").click()
    expect(manager.locator("#start0")).to_have_value("00:00")
    expect(manager.locator("#end0")).to_have_value("08:00")
    act(manager,"save")
    expect(manager.locator("#drawer")).to_be_hidden()
    navigate(page, f"/checks?week={cutoff}")
    expect(carry).to_have_count(0)


if __name__ == "__main__":
    with sync_playwright() as p, launch_browser(p.chromium) as browser, disposable_server() as (url, password):
        with_accounts(browser, url, password, run)
