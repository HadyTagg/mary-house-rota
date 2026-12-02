"""Exact duty dates and times, rounded payroll, historical roles and staff identity."""
from tab_controls import tab_control
import sys
from pathlib import Path
from playwright.sync_api import expect, sync_playwright
from findings import act, commit, disposable_server, launch_browser, login, tab
from handover_pdf import assert_pdf_week, prepare_print, printed
from review13 import iso, with_accounts
from review15 import audit_events


def workflows(page, view, second, other, reader, staff, navigate, request, decision):
    def state():
        return request(page, "rota")

    def manager(week=0):
        navigate(page, "/manager?week=" + str(week))
        expect(view.locator(".personrow").first).to_be_visible()

    def allocate(pid, day, kind, parts):
        return request(page, "shift", dict(person=pid, day=day, kind=kind, parts=parts))

    def publish():
        manager()
        act(view, "publish")
        view.locator("#pubReason").fill("Fictional issue for review")
        commit(view)
        return state()["ledger"]["publications"][-1]

    def pay(pid):
        manager()
        tab(view, "payroll")
        view.locator("#payPerson").select_option(pid)

    def pdf(pid, expected, version=None):
        pay(pid)
        if version:
            tab_control(view, "handoverChoice").select_option("4/" + str(version))
        prepare_print(view)
        act(view, "printPay")
        assert_pdf_week(printed(page, view), 0, expected)

    def sign():
        pay("MH001")
        act(view, "closePay")
        commit(view)

    def unlock():
        pay("MH001")
        act(view, "unlockPay")
        view.locator("#unlockReason").fill("Fictional correction")
        commit(view)

    def training(sid):
        manager()
        tab(view, "training")
        view.locator(f'[data-session="{sid}"]').first.click()

    def attend(sid, pid, mode):
        training(sid)
        view.locator(f'[data-attend="{sid},{pid}"]').click()
        view.locator("#attMode").select_option(mode)
        if mode == "partial":
            view.locator("#attStart").fill("10:00")
            view.locator("#attEnd").fill("10:05")
        commit(view)

    def agreement(pid, limit=None, count=None, firm=True, **fields):
        decision("agreement", person=pid, days=list(range(7)), kinds=["Early","Custom","Night","Split"],
                 start=None, end=None, limit=limit, maxShifts=count, firm=firm, notes="",
                 **{"from":0,"to":27,**fields})

    def profile(pid, week=0):
        manager(week)
        tab(view, "staff")
        view.locator(f'[data-profile="{pid}"]').click()

    def audit(action, pid=None, outcome="completed", record=None):
        return audit_events(page, view, navigate, request, action, pid, outcome, "rowan.ellis", record)

    decision("payrollWindow", start=0, length=4)
    case=sys.argv[2]
    if case=="pay":
        allocate("MH001",3,"Split",[[1080,1140],[840,1020]])
        allocate("MH002",3,"Custom",[[1080,1140]])
        allocate("MH002",4,"Custom",[[840,1020]])
        allocate("MH003",6,"Night",[[1230,480]])
        allocate("MH004",6,"Split",[[1230,1410],[60,480]])
        publish()
        for p in ["MH001","MH002"]:
            pdf(p,{4:4,10:3})
        sign()
        for p in ["MH001","MH002"]:
            pdf(p,{4:4,10:3},1)
        pdf("MH003",{4:11.5,10:11.5},1)
        pdf("MH004",{4:10,10:10},1)
        original=state()["ledger"]["closed"]
        unlock()
        decision("shiftTimes", day=4, times={"Early":[450,870],"Late":[855,1260],"Night":[1230,480],"Long day":[450,1260]})
        sid=decision("session",day=4,title="Friday workshop",people=["MH001","MH002"],mode="timed",start=870,end=900)["session"]
        for p in ["MH001","MH002"]:
            attend(sid,p,"full")
        sign()
        for p in ["MH001","MH002"]:
            pdf(p,{4:3.5,5:.5,10:2.25},2)
        pdf("MH001",{4:4,10:3},1)
        assert original==state()["ledger"]["periods"][0]
        audit("attendance","MH001",record=sid)
    elif case=="training":
        pid="MH001"
        sid=decision("session",day=0,title="Five minute course",people=[pid],mode="direct",credit=5)["session"]
        allocate(pid,0,"Early",[[450,880]])
        decision("target",day=0,band="Early",counts={"Registered nurse":1})
        attend(sid,pid,"full")
        training(sid)
        expect(view.locator("#drawer")).to_contain_text("timing unresolved",ignore_case=True)
        pay(pid)
        expect(view.locator('[data-action="closePay"]')).to_be_disabled()
        assert "start and finish" in decision("close",422,start=0,weeks=4)["error"]
        attend(sid,pid,"absent")
        first=publish()
        assert not any(g["day"]==0 for g in first["gaps"])
        sign()
        pdf(pid,{1:7.25,4:7.25,5:0},1)
        unlock()
        attend(sid,pid,"partial")
        manager()
        view.locator('thead [data-day="0"]').click()
        expect(view.locator(".issue-card").first).to_contain_text("10:00–10:05")
        last=publish()
        assert [(g["start"],g["end"]) for g in last["gaps"] if g["day"]==0]==[(600,605)]
        navigate(reader,"/planner?week=0")
        cell=staff.locator(".personrow").filter(has_text=state()["people"][0]["name"]).locator("td").first
        for t in ["07:30–10:00","10:05–14:40","10:00–10:05"]:
            expect(cell).to_contain_text(t)
        pdf(pid,{1:7,4:7,5:0})
        sign()
        pdf(pid,{1:7,4:7,5:0},2)
        audit("attendance",pid,record=sid)
    elif case=="duration":
        pid="MH003"
        manager()
        tab(view,"training")
        act(view,"bookTraining")
        view.locator("#trTitle").fill("Decimal duration control")
        view.locator("#trDay").fill(iso(28))
        view.locator("#trMode").select_option("direct")
        view.locator("#trHrs").fill("0.4")
        view.locator('[name="trPeople"][value="MH004"]').check()
        commit(view)
        assert state()["sessions"][-1]["credit"]==24
        sid=decision("session",day=0,title="Historical course",people=[pid],mode="direct",credit=20)["session"]
        attend(sid,pid,"full")
        entry=state()["ledger"]["attendance"]
        training(sid)
        view.locator("[data-editsession]").click()
        view.locator("#trTitle").fill("Renamed course")
        commit(view)
        assert next(s["credit"] for s in state()["sessions"] if s["id"]==sid)==20 and state()["ledger"]["attendance"]==entry
        changes=request(page,"audit",dict(action="session",q=sid,export=True))["rows"]
        assert any(set(e["changes"])=={"title"} for e in changes),changes
        publish()
        sign()
        pdf(pid,{1:.25,5:.25},1)
        frozen=state()["ledger"]["closed"]
        unlock()
        training(sid)
        view.locator("[data-editsession]").click()
        view.locator("#trHrs").fill("0.4")
        commit(view)
        assert next(s["credit"] for s in state()["sessions"] if s["id"]==sid)==24
        training(sid)
        view.locator(f'[data-attend="{sid},{pid}"]').click()
        view.locator("#attDate").select_option("new")
        view.locator("#attMode").select_option("full")
        commit(view)
        sign()
        pdf(pid,{1:.5,5:.5},2)
        assert state()["ledger"]["periods"][0]==frozen
        changes=request(page,"audit",dict(action="session",q=sid,export=True))["rows"]
        assert any(e["changes"].get("credit")=={"before":20,"after":24} for e in changes),changes
        audit("session",pid,record=sid)
    elif case=="retained":
        pid, peer = "MH001", "MH002"
        person_name = state()["people"][0]["name"]
        sid = decision("session", title="Original workshop", day=0, people=[pid, peer],
                       mode="timed", start=540, end=600)["session"]
        attend(sid, pid, "full")
        original = publish()
        training(sid)
        view.locator("[data-editsession]").click()
        view.locator("#trDay").fill(iso(28))
        view.locator(f'[name="trPeople"][value="{pid}"]').uncheck()
        commit(view)
        page.reload()
        manager()
        row = view.locator(".personrow").filter(has_text=person_name).first
        expect(row.locator(".weekly-hours").first).to_contain_text("1 h total")
        expect(row.locator(".training-hours")).to_contain_text("Includes 1 h training")
        expect(row.locator(".chip.training")).to_contain_text("Attendance review required")
        manager(4)
        expect(row.locator(".weekly-hours").first).to_contain_text("0 h total")
        expect(row.locator(".chip.training")).to_have_count(0)
        publish()
        navigate(reader, "/planner?week=0")
        staff_cell = staff.locator(".personrow").filter(has_text=person_name).locator("td").first
        expect(staff_cell).to_contain_text("09:00–10:00")
        expect(staff_cell).to_contain_text("Attended")
        expect(staff_cell).not_to_contain_text("review required")
        assert "Reconcile" in decision("close", 422, start=0, weeks=4)["error"]
        pdf(pid, {1:1, 5:1})
        attend(sid, pid, "full")
        manager()
        expect(row.locator(".chip.training")).not_to_contain_text("review required")
        sign()
        pdf(pid, {1:1, 5:1}, 1)
        assert original in state()["ledger"]["publications"]
    elif case=="minutes":
        pid = "MH003"
        manager()
        tab(view, "training")
        for raw, minutes in [("0.10", 6), ("0.20", 12)]:
            act(view, "bookTraining")
            view.locator("#trTitle").fill(f"Direct {minutes}")
            view.locator("#trDay").fill(iso(0))
            view.locator("#trMode").select_option("direct")
            view.locator("#trHrs").fill(raw)
            view.locator(f'[name="trPeople"][value="{pid}"]').check()
            commit(view)
            session = state()["sessions"][-1]
            assert session["credit"] == minutes
            attend(session["id"], pid, "full")
            record = state()["ledger"]["attendance"][session["id"]+"-"+pid]
            assert record["paid"] == (0 if minutes == 6 else 15)
            training(session["id"])
            expect(view.locator("#drawer")).to_contain_text(f"{minutes} minutes attended")
            manager()
            tab(view, "training")
        publish()
        navigate(reader, "/planner?week=0")
        name = next(p["name"] for p in state()["people"] if p["id"] == pid)
        cell = staff.locator(".personrow").filter(has_text=name).locator("td").first
        for label in ["6 minutes", "12 minutes"]:
            expect(cell).to_contain_text(label)
        sign()
        pdf(pid, {1:.25, 5:.25}, 1)
    elif case=="profile":
        pid="MH001"
        allocate(pid,0,"Early",[[450,870]])
        decision("target",day=0,band="Early",counts={"Registered nurse":1})
        profile(pid)
        view.locator("#roleDay").fill(iso(7))
        view.locator("#staffRole").select_option("Support worker")
        commit(view)
        decision("role",id="Registered nurse",name="Registered Nurse",archived=True)
        before=state()
        profile(pid)
        chooser=view.locator("#staffRole")
        expect(chooser).to_have_value("Registered nurse")
        expect(chooser.locator("option:checked")).to_contain_text("Archived")
        view.locator("#roleDay").fill(iso(7))
        expect(chooser).to_have_value("Support worker")
        view.locator("#roleDay").fill(iso(0))
        expect(chooser).to_have_value("Registered nurse")
        view.locator("#staffEmail").fill("updated@example.invalid")
        commit(view)
        after=state()
        assert after["people"]==before["people"] and after["ledger"]["roleDates"]==before["ledger"]["roleDates"]
        events=request(page,"audit",dict(action="profile",person=pid,export=True))["rows"]
        assert any(set(e["changes"])=={"email"} for e in events),events
        assert "archived" in request(page,"shift",dict(person=pid,day=1,kind="Early",parts=[[450,870]]),422)["error"]
        issue=publish()
        assert not any(g["day"]==0 for g in issue["gaps"])
        profile(pid,1)
        expect(chooser).to_have_value("Support worker")
        navigate(reader,"/planner?week=0")
        staff.locator("#role").select_option("Registered Nurse")
        expect(staff.locator(".personrow").filter(has_text=before["people"][0]["name"])).to_contain_text("07:30–14:30")
        audit("profile",pid)
    elif case=="identity":
        for pid in ["MH013","MH050"]:
            profile(pid)
            view.locator("#staffName").fill("Alex Sample")
            view.locator("#staffRole").select_option("Support worker")
            commit(view)
        allocate("MH050",0,"Early",[[450,870]])
        allocate("MH013",0,"Late",[[840,1260]])
        issue=publish()
        temp=request(page,"accounts",dict(action="create",person="MH013",username="alex.second",access="Staff"))
        request(second,"logout",{})
        navigate(second,"/planner")
        login(other,"alex.second",temp["temporaryPassword"])
        expect(other.locator("h1")).to_have_text("Set your password")
        other.locator("#password").fill("Fictional-Test-Password-27")
        other.locator("#loginForm button").click()
        expect(other.locator("#jumpWeek")).to_be_visible()
        def check(host,v,kind,count=2,name="Alex Sample"):
            navigate(host,"/planner?week=0")
            v.locator("#role").select_option("Support Worker")
            v.locator("#find").fill(name)
            rows=v.locator(".personrow")
            expect(rows).to_have_count(count)
            own=rows.filter(has_text="· You")
            expect(own).to_have_count(1)
            expect(own.locator("td").first).to_contain_text(kind)
            response=request(host,"planner?week=0")
            assert all(set(p)<= {"name","days","self"} for g in response["groups"] for p in g["staff"])
        for host,v,k in [(reader,staff,"Early"),(second,other,"Late")]:
            check(host,v,k)
        profile("MH013")
        view.locator("#staffName").fill("Alex Renamed")
        commit(view)
        check(second,other,"Late")
        publish()
        check(second,other,"Late",1,"Alex Renamed")
        check(reader,staff,"Early",1)
        assert state()["ledger"]["publications"][0]==issue
    elif case=="limits":
        def save_ui(pid,day,finish,blocked=False):
            manager()
            act(view,"add")
            view.locator("#quickPerson").select_option(pid)
            view.locator("#quickDay").fill(iso(day))
            act(view,"quickDetails")
            view.locator("#kind").select_option("Early")
            view.locator("#end0").fill(finish)
            act(view,"save")
            if blocked:
                expect(view.locator("#error")).to_contain_text("21.5 hours")
            else:
                expect(view.locator("#drawer")).to_be_hidden()
        agreement("MH001",limit=1275)
        agreement("MH002",limit=1290)
        for pid,finish in [("MH001",877),("MH002",878)]:
            for day in [0,1]:
                allocate(pid,day,"Early",[[450,finish]])
        save_ui("MH001",2,"14:37")
        publish()
        save_ui("MH002",2,"14:38",True)
        assert len(state()["shifts"])==5
        source=allocate("MH002",-5,"Early",[[450,878]])
        before=state()
        manager(-1)
        view.locator(f'[data-edit="{source["id"]}"]').first.click()
        view.locator("#when").fill(iso(2))
        act(view,"save")
        expect(view.locator("#error")).to_contain_text("21.5 hours")
        assert state()==before
        manager(-1)
        act(view,"copyWeek")
        view.locator("#copyTo").fill(iso(0))
        act(view,"commitDecision")
        expect(view.locator("#decisionError")).to_contain_text("21.5 hours")
        assert state()==before
        uid=next(a["id"] for a in state()["ledger"]["agreements"] if a["person"]=="MH002")
        agreement("MH002",limit=1290,firm=False,id=uid)
        save_ui("MH002",2,"14:38")
        assert any(not w["firm"] for w in publish()["warnings"])
        agreement("MH002",limit=1290,id=uid)
        before=state()["ledger"]["publications"]
        assert "21.5 hours" in decision("publish",422,week=0,reason="Review")["error"]
        assert before==state()["ledger"]["publications"]
        agreement("MH002",limit=1290,firm=False,id=uid)
        monday=allocate("MH003",0,"Custom",[[450,870]])
        decision("actual",id=monday["id"],category="Sick leave",minutes=420,reason="Whole shift")
        agreement("MH003",count=1)
        save_ui("MH003",1,"14:30")
        publish()
        sign()
        for pid,worked in [("MH001",21),("MH002",21.75),("MH003",7)]:
            pdf(pid,{4:worked},1)
        audit("publish",outcome="blocked")
    else:
        raise ValueError(case)
    print("PASS",case,flush=True)


if __name__=="__main__":
    with sync_playwright() as p, launch_browser(p.chromium) as browser:
        if sys.argv[1]=="--postgres":
            with disposable_server() as (url,password):
                with_accounts(browser,url,password,workflows)
        else:
            with_accounts(browser,Path(sys.argv[1]).resolve().as_uri(),None,workflows)
