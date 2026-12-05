"""Run the same calculation checks through the PostgreSQL and standalone preview APIs."""
from datetime import date, datetime
from zoneinfo import ZoneInfo
import sys
from pathlib import Path
from playwright.sync_api import expect, sync_playwright
from findings import disposable_server, launch_browser, tab
from review13 import iso, with_accounts


def check(page, view, signer, signer_view, reader, staff, navigate, request, decision):
    def search(**filters):
        return request(page, "audit", dict(export=True, **filters))["rows"]

    for dates in [dict(first="2026-02-30"), dict(first=iso(2),last=iso(1))]:
        assert "date" in request(page,"audit",dates,422)["error"]
    for route in ("planner", "planner-version"):
        for query in ("", "?week=1.0", "?week=2e1"):
            assert request(reader,route+query,expected=400)["error"] == "Unknown week."
        assert request(reader,route+"?week=-1")["week"] == -1
    person = "MH001"
    for day, kind, parts in [(0, "Early", [[450, 870]]), (6, "Night", [[1230, 480]])]:
        shift = request(page, "shift", dict(day=day, kind=kind, parts=parts, person=person))
    request(page, "shift", shift)
    for day in (6, 7):
        rows = search(action="Save shift", first=iso(day), last=iso(day))
        assert len(rows) == 1 and rows[0]["spans"] == [[6, 7]]
        assert search(id=rows[0]["related"])[0]["action"] == "Add shift"

    decision("copyWeek", week=0, to=2)
    for day, count in [(14, 2), (16, 0), (20, 2), (21, 2)]:
        rows = search(action="copyWeek", first=iso(day), last=iso(day))
        assert len(rows) == count, (day, rows)
        if count:
            summary = next(r for r in rows if r["type"] == "operation")
            assert summary["count"] == 2 and summary["spans"] == [[14, 14], [20, 21]]

    decision("session", title="Équipe handover", day=1, mode="direct", credit=15, people=[person])
    assert len(search(action="session", q="HANDOVER Équipe")) == 1
    assert search(action="session", q="hando") == []
    assert len(search(action="session", person=person)) == 1
    assert search(action="session", person="MH00") == []
    state = request(page, "rota")
    decision("attendance", session=state["sessions"][0]["id"], person=person, attendanceMode="full")
    decision("session", title="Overnight learning", day=7, mode="timed", start=420, end=480, people=[person])
    course=next(s for s in request(page,"rota")["sessions"] if s["title"]=="Overnight learning")
    decision("attendance", session=course["id"], person=person, attendanceMode="full")
    alongside=request(page,"shift",dict(person="MH050",kind="Night",day=13,parts=[[1230,480]]))
    decision("booking",person="MH050",category="Annual leave",
             rows=[dict(day=14,creditShift=alongside["id"],leave=120)])
    navigate(page,"/manager?week=1")
    credit_card=view.locator('[data-edit="'+alongside["id"]+'"]')
    credit=view.locator(".shift-card").filter(has=credit_card)
    expect(credit.locator("summary")).to_have_text("Leave credit · Mon 14 Dec")
    expect(credit.locator(".card-breakdown")).to_be_hidden()
    credit.locator("summary").press("Enter")
    expect(credit.locator(".card-breakdown")).to_be_visible()
    expect(credit.locator(".card-breakdown")).to_contain_text("Annual leave alongside work · Mon 14 Dec · 2 h")
    credit_card.click()
    expect(view.locator('#drawer [data-booking]')).to_contain_text("Annual leave alongside work")
    navigate(page,"/manager?week=2")
    expect(view.locator('.personrow [data-booking]')).to_have_count(0)
    decision("payrollWindow",start=0,length=4)
    navigate(page,"/manager?week=0")
    night=view.locator('[data-edit="'+shift["id"]+'"]')
    night_card=view.locator(".shift-card").filter(has=night)
    expect(night).to_contain_text("20:30–08:00 Mon")
    expect(night_card.locator("summary")).to_have_text("Training · Mon 7 Dec")
    night_card.locator("summary").click()
    training=night_card.locator(".card-timeline li").filter(has_text="Training")
    expect(training).to_contain_text("07:00–08:00")
    expect(night_card.locator(".timeline-date").last).to_have_text("Mon 7 Dec")
    tab(view,"payroll")
    view.locator("#payPerson").select_option(person)
    detail=view.locator(".pay .dayline").filter(has=view.locator('[data-actual="'+shift["id"]+'"]'))
    expect(detail).to_contain_text("Care hours after training · 10.5 h")
    cells=view.locator(".payScroll tbody tr").first.locator("td")
    expect(cells.nth(4)).to_have_text("17.5")
    def check_departure_dates(date_id, time_id):
        day, time = view.locator(date_id), view.locator(time_id)
        day.select_option("6")
        expect(time).to_have_value("22:15")
        day.select_option("7")
        expect(time).to_have_value("04:00")
        time.fill("03:00")
        day.select_option("6")
        expect(time).to_have_value("03:00")

    detail.get_by_role("button",name="Open on planner").click()
    expect(view.locator("#drawer")).to_contain_text("Record shift attendance")
    navigate(page,"/manager?week=0")
    view.locator('[data-edit="'+shift["id"]+'"]').first.click()
    view.locator("[data-sickness]").click()
    view.locator("#sickMode").select_option("left")
    check_departure_dates("#sickDate","#sickTime")
    decision("target", day=0, band="Early", nurse=1, senior=0, support=0)
    decision("publish", week=0, reason="Review effective staffing")
    decision("close", start=0, weeks=4)
    ledger = request(page, "rota")["ledger"]
    gaps = ledger["publications"][-1]["gaps"]
    stamp=datetime.fromisoformat(ledger["publications"][-1]["stamp"].replace("Z","+00:00"))
    today=(stamp.astimezone(ZoneInfo("Europe/London")).date()-date.fromisoformat(iso(0))).days
    assert [g["day"] for g in gaps if g["role"] == "Registered nurse"] == list(range(max(1,today),7))
    navigate(reader,"/planner?week=0")
    sunday=staff.locator(".personrow").filter(has_text="Orla Fenwick").locator("td").nth(6)
    expect(sunday.locator("summary")).to_contain_text("Training · Mon 7 Dec")
    expect(sunday.locator(".card-breakdown")).to_be_hidden()
    sunday.locator("summary").press("Enter")
    expect(sunday.locator(".card-breakdown")).to_be_visible()
    training=sunday.locator(".card-timeline li").filter(has_text="Training")
    expect(training).to_contain_text("07:00–08:00")
    expect(sunday.locator(".timeline-date").last).to_have_text("Mon 7 Dec")
    rows = next(p for p in ledger["closed"]["report"] if p["id"] == person)["rows"]
    assert [(r["Care worked"],r["Weekend worked"],r["Training paid"]) for r in rows] == [
        (1050,630,15),(0,0,60),(1110,690,0),(0,0,0)]
    print("Verified identical staffing, signed minutes, audit search counts and affected dates.", flush=True)


if __name__ == "__main__":
    with sync_playwright() as p, launch_browser(p.chromium) as browser:
        if sys.argv[1] == "--postgres":
            with disposable_server() as (url, password):
                with_accounts(browser, url, password, check)
        else:
            source = sys.argv[1]
            url = source if source.startswith("http") else Path(source).resolve().as_uri()
            with_accounts(browser, url, None, check)
