"""Additional manager and staff journeys, run by findings.py in its disposable PostgreSQL fixture."""
from findings import open_audit_filters, open_audit_record
import csv
import json
import re
from datetime import date,timedelta
from playwright.sync_api import expect

def run(page,staff,base,manager,api,state,decision,allocation,payroll,report,publish,act,tab,commit):
    first=210
    iso=lambda d:(date(2026,11,30)+timedelta(days=d)).isoformat()
    roles=state()["people"]
    nurses=[p for p in roles if p["role"]=="Registered nurse"]
    role="Registered nurse"
    def go(day=first):manager(day//7)
    def select_day(day):
        page.locator(f'thead [data-day="{day}"]').click()
    def adjust(person,shift):
        payroll(person);page.locator(f'[data-actual="{shift["id"]}"]').click()
    def report_for(person,expected):
        go();payroll(person);report(expected)
    def close_drawer():act(page,"close")
    def staff_row(person):
        staff.goto(base+"/planner?week="+str(first//7))
        name=next(p["name"] for p in roles if p["id"]==person)
        row=staff.locator(".personrow").filter(has_text=name)
        expect(row).to_be_visible();return row
    def open_quick(person,day):
        act(page,"add");page.locator("#quickPerson").select_option(person)
        page.locator("#quickDay").fill(iso(day))
    def add_ui(person,day,kind):
        open_quick(person,day);page.locator(f'[data-quick="{kind}"]').click()
        expect(page.locator("#drawer")).to_be_hidden()
    decision("payrollWindow",start=30,length=4)
    person="MH020";s=allocation(person,first)
    go();adjust(person,s)
    page.locator("#category").select_option("Annual leave");page.locator("#adjustReason").fill("Test whole shift off");commit(page)
    tab(page,"rota");page.once("dialog",lambda d:d.accept());add_ui(person,first,"Early")
    pickup=next(x for x in state()["shifts"] if x["day"]==first and x["person"]==person and x["id"]!=s["id"])
    go();adjust(person,s);page.locator("#category").select_option("Care worked")
    page.locator("#adjustReason").fill("Attempted restoration");act(page,"commitDecision")
    for ref in (s["id"],pickup["id"]):expect(page.locator("#decisionError")).to_contain_text(ref)
    go();payroll(person);report({1:14,4:7,6:7})
    print("PASS MHR-013 manager pickup and blank-time restoration blocked, both records survive",flush=True)

    rn=nurses[0];original=allocation(rn["id"],first+1)
    decision("target",band="Early",day=first+1,counts={role:1})
    decision("profile",person=rn["id"],name=rn["name"],sex="Not recorded",role="Support worker",roleDay=first+1)
    def role_gap(expected):
        go();select_day(first+1)
        cards=page.locator(".issue-card").filter(has_text="Registered Nurse").filter(has_text="Early")
        expect(cards).to_have_count(len(expected))
        for card,duration in zip(cards.all(),expected):
            expect(card).to_contain_text(duration);expect(card).to_contain_text("0 of 1")
            card.locator("summary").click();expect(card).to_contain_text("Nobody counted")
    def annual(start,booking=None):
        decision("booking",person=rn["id"],category="Annual leave",id=booking,
                 rows=[dict(day=first+1,shift=original["id"],start=start,end=870)])
    full=["07:30–14:30"];role_gap(full);annual(750);role_gap(full)
    bid=state()["ledger"]["bookings"][-1]["id"];annual(720,bid);role_gap(full)
    decision("booking",id=bid,rows=[]);role_gap(full);annual(750)
    print("PASS MHR-014 leave create/amend/cancel, full deficit and nobody counted",flush=True)

    for route,person,day in [("payroll","MH030",first+2),("planner","MH031",first+3)]:
        s=allocation(person,day)
        decision("actual",id=s["id"],category="Care worked",minutes=240,start=630,end=870,
                 extraPaid=60,extraReason="Fictional independent credit",reason="Recorded late start")
        go()
        if route=="payroll":
            adjust(person,s);page.locator("[data-departure]").click()
            page.locator("#leftTime").fill("12:30");page.locator("#departureReason").fill("Test departure")
            preview=page.locator("#departureImpact")
        else:
            page.locator(f'[data-edit="{s["id"]}"]').click();page.locator("[data-sickness]").click()
            page.locator("#sickMode").select_option("left")
            page.locator("#sickTime").fill("12:30");preview=page.locator("#sickPreview")
        for text in ["2 h worked","10:30–12:30","12:30–14:30","1 h exceptional"]:expect(preview).to_contain_text(text)
        commit(page);go()
        chip=page.locator(f'[data-edit="{s["id"]}"]').first
        expect(chip).to_contain_text("Worked 10:30–12:30");expect(chip).to_contain_text("12:30–14:30")
        select_day(day);name=next(p["name"] for p in roles if p["id"]==person)
        expect(page.locator(".dayline").filter(has_text=name)).to_contain_text("10:30–12:30")
        close_drawer();publish();cell=staff_row(person).locator("td").nth(day-first)
        expect(cell).to_contain_text("10:30–12:30");expect(cell).not_to_contain_text("Sick")
        report_for(person,{1:5,4:2,9:2})
        go();chip.click()
        if route=="payroll":
            page.locator("[data-sickness]").click();page.locator("[data-clearlegacy]").click()
            page.locator("#clearReason").fill("Restore actual attendance")
        else:
            page.locator("#drawer [data-booking]").click();page.locator("[data-cancelbooking]").click()
        commit(page)
        report_for(person,{1:5,4:4,9:0})
        record=next(x for x in state()["ledger"]["actuals"] if x["id"]==s["id"])
        assert record["extraPaid"]==60 and record["extraReason"]=="Fictional independent credit"
    print("PASS MHR-015 both forms, previews, exact day and staff availability, PDF figures, cancellation",flush=True)

    person="MH032";night=allocation(person,first,1230,480,"Night")
    go();adjust(person,night);page.locator("#actStart").fill("08:00");page.locator("#actEnd").fill("09:00")
    page.locator("#adjustReason").fill("Correct Tuesday interval");act(page,"commitDecision")
    expect(page.locator("#decisionError")).to_contain_text("civil date")
    page.locator("#actualDay").select_option(str(first+1));commit(page)
    go();select_day(first)
    line=page.locator(".dayline").filter(has_text=next(p["name"] for p in roles if p["id"]==person))
    expect(line).to_contain_text("No confirmed interval")
    close_drawer();select_day(first+1);expect(line).to_contain_text("08:00–09:00")
    close_drawer();publish()
    rr=staff_row(person);expect(rr.locator("td").nth(0)).not_to_contain_text("08:00–09:00")
    expect(rr.locator("td").nth(1)).to_contain_text("08:00–09:00")
    report_for(person,{1:1,4:1})
    events=api("audit",dict(person=person,action="actual",first=iso(first+1),last=iso(first+1),export=True))["rows"]
    assert any(e.get("record")==night["id"] and e["changes"]["actualDay"]["after"]==first+1 for e in events)
    print("PASS MHR-016 explicit date required, Tuesday-only availability after reload and republication",flush=True)

    person="MH033";day=first+4
    decision("session",day=day,title="Separate practice workshop",mode="timed",context="separate",start=540,end=600,people=[person])
    session=state()["sessions"][-1]["id"];go()
    open_quick(person,day);expect(page.locator('[data-quick="Early"]')).to_be_disabled();close_drawer()
    tab(page,"training");page.locator(f'[data-session="{session}"]').first.click();page.locator("[data-attend]").click()
    page.locator("#attMode").select_option("absent");commit(page);go()
    open_quick(person,day);page.locator('[data-quick="Early"]').click();expect(page.locator("#drawer")).to_be_hidden()
    report_for(person,{1:7,4:7,5:0})
    go();select_day(day);expect(page.locator(".dayline").filter(has_text=next(p["name"] for p in roles if p["id"]==person))).to_contain_text("07:30–14:30")
    print("PASS MHR-018 resolved absence releases Early, saves and reloads 7 care / 0 training",flush=True)

    person="MH034";day=first+6;s=allocation(person,day,1230,480,"Night")
    go();page.locator(f'[data-edit="{s["id"]}"]').click();page.locator("[data-sickness]").click()
    page.locator("#sickMode").select_option("left")
    page.locator("#sickTime").fill("04:00");commit(page)
    page.goto(base+"/audit");open_audit_filters(page);page.locator('[name=action]').fill("booking");page.locator('[name=person]').fill(person)
    def date_search(day):
        page.locator('[name=first]').fill(iso(day));page.locator('[name=last]').fill(iso(day));page.locator("#auditFilters button").click()
    date_search(day+1);expect(page.locator(".audit-row")).to_have_count(2)
    ids=set()
    for r in page.locator(".audit-row").all():
        open_audit_record(r);expect(r.locator("pre")).to_contain_text('"id"')
        ids.add(json.loads(r.locator("pre").inner_text())["id"])
    with page.expect_download() as dl:page.locator("#auditExport").click()
    with open(dl.value.path(),encoding="utf-8-sig") as f:
        records=list(csv.DictReader(f))
        assert {r["id"] for r in records}==ids and {r["type"] for r in records}=={"leave","outcome"}
    date_search(day+2);expect(page.locator("#auditRows")).to_contain_text("No matching events")
    print("PASS MHR-019 Sunday Night sickness searchable on Monday, details and CSV agree, Tuesday excluded",flush=True)

    go();payroll("MH020");act(page,"closePay");commit(page)
    expect(page.locator(".period-dates")).to_contain_text("Signed v1");report({1:14,4:7,6:7})
    role_gap(full)
    decision("unlock",weeks=34,version=1,reason="Test RN coverage")
    allocation(nurses[1]["id"],first+1,600,750)
    role_gap(["07:30–10:00","12:30–14:30"])
    print("PASS MHR-013 signed handover / printed care 7 h; MHR-014 signed gap and exact eligible cover",flush=True)

    for today in [first+37,first+42]:
        page.clock.set_fixed_time(iso(today)+"T10:00:00Z")
        decision("target",day=today-1,band="Night",counts={role:1})
        decision("target",day=today+1,band="Night",counts={role:0})
        go(today)
        tab(page,"checks")
        gaps=page.locator("#content .issue-card")
        date_text=date.fromisoformat(iso(today)).strftime("%a %-d %b")
        dated_gaps=gaps.filter(has=page.locator("p").filter(has_text=re.compile("^"+date_text+" ·"))).filter(has_text="Registered Nurse needed")
        morning=dated_gaps.filter(has_text="00:00–08:00")
        expect(morning).to_have_count(1);expect(morning).to_contain_text("From")
        expect(dated_gaps.filter(has_text="20:30–00:00")).to_have_count(1)
        assert not gaps.locator("[data-gap]").evaluate_all("(buttons,day)=>buttons.some(b=>JSON.parse(b.dataset.gap).day<day)",today)
        morning.get_by_role("button",name="Add cover").click()
        expect(page.locator("#start0")).to_have_value("00:00");expect(page.locator("#end0")).to_have_value("08:00")
    print("PASS MHR-020 Wednesday and Monday carry-in, separate evening, exact add-cover form, no elapsed gaps",flush=True)
