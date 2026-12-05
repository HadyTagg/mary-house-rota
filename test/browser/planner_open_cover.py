"""A deleted Late duty belongs in Open cover, even when the handover is fully staffed."""
from playwright.sync_api import expect, sync_playwright

from findings import act, commit, disposable_server, launch_browser
from review13 import next_future_week, with_accounts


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
    late_gap.locator("[data-day]").click()
    expect(manager.locator("#drawer .issue-card")).to_contain_text("0 of 1 in cover")
    expect(manager.locator("#drawer .dayline")).not_to_contain_text("Late · 14:30–21:00")
    act(manager, "close")

    # Training stays on the duty. The resulting shortage belongs in Open cover.
    decision("session", day=day, title="Morning training", mode="timed", context="auto",
             start=540, end=600, people=["MH001"])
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
    early_gap.locator("[data-day]").click()
    expect(manager.locator("#drawer .issue-card").first).to_contain_text("0 of 1 in cover")
    expect(manager.locator("#drawer .dayline .shift-card [data-warning]")).to_have_count(0)
    act(manager,"close")
    expect(early_card).not_to_contain_text("Late · 14:30–21:00")

    request(page, "shift", dict(person="MH002", day=day, kind="Late", parts=[[840, 1260]]))
    navigate(page, f"/manager?week={week}")
    expect(cell.locator(".planner-card")).to_have_count(1)
    expect(cell).to_contain_text("Early · 09:00–10:00")
    expect(late_gap).to_have_count(0)


if __name__ == "__main__":
    with sync_playwright() as p, launch_browser(p.chromium) as browser, disposable_server() as (url, password):
        with_accounts(browser, url, password, run)
