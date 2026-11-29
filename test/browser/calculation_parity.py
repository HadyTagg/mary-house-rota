"""Run the same calculation checks through the PostgreSQL and standalone preview APIs."""
import sys
from pathlib import Path
from playwright.sync_api import sync_playwright
from findings import disposable_server, launch_browser
from review13 import iso, with_accounts


def check(page, view, signer, signer_view, reader, staff, navigate, request, decision):
    def search(**filters):
        return request(page, "audit", dict(export=True, **filters))["rows"]

    for dates in [dict(first="2026-02-30"), dict(first=iso(2),last=iso(1))]:
        assert "date" in request(page,"audit",dates,422)["error"]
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
    decision("target", day=0, band="Early", nurse=1, senior=0, support=0)
    decision("publish", week=0, reason="Review effective staffing")
    decision("close", start=0, weeks=4)
    ledger = request(page, "rota")["ledger"]
    gaps = ledger["publications"][-1]["gaps"]
    assert [g["day"] for g in gaps if g["role"] == "Registered nurse"] == list(range(1,7))
    rows = next(p for p in ledger["closed"]["report"] if p["id"] == person)["rows"]
    assert [(r["Care worked"],r["Weekend worked"],r["Training paid"]) for r in rows] == [
        (1110,690,15),(0,0,0),(1110,690,0),(0,0,0)]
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
