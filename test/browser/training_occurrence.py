"""Check retained training, exact attendance and paid hours on both delivered interfaces."""
from tab_controls import tab_control
import os
import subprocess
import sys
from pathlib import Path

from playwright.sync_api import expect, sync_playwright

from findings import act, commit, disposable_server, launch_browser, tab
from handover_pdf import assert_pdf_week, prepare_print, printed
from review13 import with_accounts


def history_only(page, database, key):
    """Reconstruct the supported record with its original course only in history."""
    if database is None:
        page.evaluate("""key => {
          const name = 'mary-house-sim-demo-team-1-17', store = JSON.parse(localStorage.getItem(name));
          const entry = store.rota.ledger.attendance[key];
          if (!entry.history[0]?.session) throw Error('Missing original occurrence');
          delete entry.event;
          localStorage.setItem(name, JSON.stringify(store));
        }""", key)
        return
    # Connect only to the cluster allocated by this test's disposable_server().
    subprocess.run(["node", "--input-type=module", "-e", """
      import pg from 'pg';
      import {readFileSync} from 'node:fs';
      const client = new pg.Client({host:'127.0.0.1', database:'postgres', user:'rota_local',
        port:Number(process.env.ROTA_PG_PORT), password:readFileSync(process.env.ROTA_DATA+'/db-password','utf8')});
      await client.connect();
      try {
        const changed = await client.query(`UPDATE mh_ledger SET payload=payload #- ARRAY['attendance',$1::text,'event']
          WHERE id=1 AND payload #> ARRAY['attendance',$1::text,'history','0','session'] IS NOT NULL`,
          [process.argv[1]]);
        if (changed.rowCount !== 1) throw Error('Missing original occurrence');
      } finally { await client.end(); }
    """, key], env={**os.environ, **database}, cwd=Path(__file__).resolve().parents[2], check=True)


def journey(database, case, before):
    def run(page, v, second, other, reader, staff, navigate, request, decision):
        def state():
            return request(page, "rota")

        names = {p["id"]: p["name"] for p in state()["people"]}

        def manager(week=0):
            navigate(page, "/manager?week=" + str(week))
            expect(v.locator(".personrow").first).to_be_visible()

        def training(day, sid):
            manager(day//7)
            tab(v, "training")
            v.locator(f'[data-session="{sid}"]').first.click()

        def attend(day, sid, person):
            training(day, sid)
            v.locator(f'[data-attend="{sid},{person}"]').click()

        def pay(person, version=None):
            manager()
            tab(v, "payroll")
            v.locator("#payPerson").select_option(person)
            if version:
                tab_control(v, "handoverChoice").select_option(version)

        def pdf(person, care, training_hours, version=None):
            pay(person, version)
            prepare_print(v)
            act(v, "printPay")
            document = printed(page, v)
            assert names[person] in document
            assert_pdf_week(document, 0, {1:care+training_hours, 4:care, 5:training_hours})
            if case == "retained":
                assert_pdf_week(document, 1, {1:0, 4:0, 5:0})
            print(person, version or "open", care, "care +", training_hours, "training", flush=True)

        def issue():
            manager()
            act(v, "publish")
            v.locator("#pubReason").fill("Fictional cover review")
            commit(v)
            navigate(reader, "/planner?week=0")
            return state()["ledger"]["publications"][-1]

        def sign(person):
            pay(person)
            act(v, "closePay")
            commit(v)

        decision("payrollWindow", start=0, length=4)
        if case == "retained":
            people = ["MH001", "MH002"]
            decision("target", day=0, band="Early", counts={"Registered nurse":2})
            for person in people:
                request(page, "shift", dict(person=person, day=0, kind="Custom", parts=[[480,720]]))
            earlier_issue = issue()
            for person in people:
                cell = staff.locator(".personrow").filter(has_text=names[person]).locator("td").first
                expect(cell).to_contain_text("08:00–12:00")
                expect(cell).not_to_contain_text("Attended")
            sign(people[0])
            earlier_signed = state()["ledger"]["closed"]
            act(v, "unlockPay")
            v.locator("#unlockReason").fill("Fictional attendance reconciliation")
            commit(v)
            fields = dict(title="Fictional team briefing", mode="timed", people=people)
            sid = decision("session", day=0, start=540, end=600, **fields)["session"]
            for person in people:
                attend(0, sid, person)
                commit(v)
            decision("session", id=sid, day=7, start=900, end=960, **fields)
            for person in people:
                attend(0, sid, person)
                v.locator("#attDate").select_option("original")
                commit(v)
            key = sid+"-"+people[0]
            history_only(page, database, key)
            entry = state()["ledger"]["attendance"][key]
            original = entry["history"][0]["session"]
            assert "event" not in entry and (original["day"],original["start"],original["end"]) == (0,540,600)
            manager()
            if not before:
                metric = v.locator('.metric[data-action="training"]')
                expect(metric.locator(".metric-value")).to_have_text("1")
                expect(metric).to_contain_text("0 bookings")
            tab(v, "training")
            for i, person in enumerate(people):
                displayed = "15:00–16:00" if before and i == 0 else "09:00–10:00"
                expect(v.locator(".listitem .sub").filter(has_text=names[person]+" · Attended")).to_contain_text(displayed)
            manager(1)
            tab(v, "training")
            rescheduled = v.locator(".listitem").filter(has_text=fields["title"])
            expect(rescheduled).to_contain_text("Scheduled Mon 7 Dec")
            expect(rescheduled).to_contain_text("15:00–16:00")
            expect(rescheduled).not_to_contain_text("Attended")
            manager()
            v.locator('thead [data-day="0"]').click()
            expect(v.locator(".issue-card").filter(has_text="09:00–10:00").first).to_contain_text("0 of 2")
            for person in people:
                expect(v.locator(".dayline").filter(has_text=names[person])).to_contain_text("08:00–09:00 / 10:00–12:00")
            issue()
            for person in people:
                cell = staff.locator(".personrow").filter(has_text=names[person]).locator("td").first
                expect(cell).to_contain_text("Attended")
                expect(cell).to_contain_text("09:00–10:00")
            for person in people:
                pdf(person, 4 if before and person == people[0] else 3, 1)
            sign(people[0])
            for person in people:
                pdf(person, 4 if before and person == people[0] else 3, 1, "4/2")
                pdf(person, 4, 0, "4/1")
            ledger = state()["ledger"]
            assert earlier_signed in ledger["periods"] and earlier_issue in ledger["publications"]
            print("Verified original staff issue, original signed version and new individual PDFs", flush=True)
            return

        decision("target", day=0, band="Early", counts={"Registered nurse":1})
        results = []
        for day, person, mode, override in [(0,"MH001","full",False), (1,"MH002","absent",False),
                                            (2,"MH003","absent",True), (3,"MH004","partial",False)]:
            request(page, "shift", dict(person=person, day=day, kind="Early", parts=[[450,880]]))
            sid = decision("session", day=day, mode="timed", start=600, end=605,
                           title="Fictional short briefing", people=[person])["session"]
            attend(day, sid, person)
            v.locator("#attMode").select_option(mode)
            if mode == "partial":
                v.locator("#attStart").fill("10:01")
                v.locator("#attEnd").fill("10:04")
            if override:
                v.locator("#override").fill("0.5")
                v.locator("#paidReason").fill("Fictional authorised training payment")
            factual = {"full":5, "absent":0, "partial":3}[mode]
            paid = 0.5 if override else 0
            summary = f"{factual} minutes attended · {paid} paid hours"
            if before:
                expect(v.locator("#attended")).to_have_value("0")
            else:
                expect(v.locator("#attendanceSummary")).to_have_text(summary)
            commit(v)
            training(day, sid)
            if before:
                expect(v.locator("#drawer")).to_contain_text(f"0 h attended · {paid} h paid")
            else:
                expect(v.locator("#drawer .listitem").filter(has_text=names[person])).to_contain_text(summary)
            manager()
            v.locator(f'thead [data-day="{day}"]').click()
            if mode == "absent":
                expect(v.locator("#drawer")).to_contain_text("All staffing targets met")
                expect(v.locator(".dayline")).to_contain_text("07:30–14:40")
            else:
                gap = "10:00–10:05" if mode == "full" else "10:01–10:04"
                expect(v.locator(".issue-card").filter(has_text=gap)).to_contain_text("0 of 1")
            print(mode, f"0 h attended · {paid} h paid" if before else summary, flush=True)
            care = 7.25 if mode == "absent" else 7
            results.append((person,care,paid))
            pdf(person, care, paid)
        # A directly recorded duration can also be factual when payroll rounds to zero.
        direct_person = "MH005"
        course = decision("session", day=4, mode="direct", credit=5,
                          title="Fictional five-minute recording", people=[direct_person])["session"]
        attend(4, course, direct_person)
        if not before:
            expect(v.locator("#attendanceSummary")).to_have_text("5 minutes attended · 0 paid hours")
        commit(v)
        issue()
        direct_cell = staff.locator(".personrow").filter(has_text=names[direct_person]).locator("td").nth(4)
        expect(direct_cell).to_contain_text("Attended")
        expect(direct_cell).to_contain_text("0 h" if before else "5 minutes")
        print("Published duration on a free date:", direct_cell.inner_text(), flush=True)
        for day, (person, _, _) in enumerate(results):
            cell = staff.locator(".personrow").filter(has_text=names[person]).locator("td").nth(day)
            if day in (1,2):
                expect(cell).not_to_contain_text("Attended")
            else:
                expect(cell).to_contain_text("10:00–10:05" if day == 0 else "10:01–10:04")
                expect(cell).to_contain_text("Attended")
        sign(results[0][0])
        results.append((direct_person,0,0))
        for person, care, paid in results:
            pdf(person, care, paid, "4/1")
        print("Verified full, absent, absent with paid override, and partial training", flush=True)
    return run


if __name__ == "__main__":
    destination, case = sys.argv[1:3]
    assert case in ("retained","short")
    before = "--before" in sys.argv
    with sync_playwright() as pw, launch_browser(pw.chromium) as browser:
        if destination == "--postgres":
            disposable = {}
            def capture(env, root):
                disposable.update({k:env[k] for k in ("ROTA_DATA","ROTA_PG_PORT")})
            with disposable_server(capture) as (url,password):
                with_accounts(browser,url,password,journey(disposable,case,before))
        else:
            with_accounts(browser,Path(destination).resolve().as_uri(),None,journey(None,case,before))
