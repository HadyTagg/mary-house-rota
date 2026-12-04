"""User-visible differential checks on fresh manager and staff accounts."""
from tab_controls import tab_control
import sys
from pathlib import Path
from playwright.sync_api import expect, sync_playwright
from findings import act, commit, disposable_server, launch_browser, tab
from handover_pdf import assert_pdf_week, prepare_print, printed
from review13 import iso, with_accounts
from review15 import audit_events


def workflows(page,v,second,other,reader,staff,navigate,request,decision):
    def state():
        return request(page,"rota")

    names={p["id"]:p["name"] for p in state()["people"]}
    a,b="MH001","MH002"

    def manager(w=0,host=page,view=v):
        navigate(host,"/manager?week="+str(w))
        expect(view.locator(".personrow").first).to_be_visible()

    def allocate(pid,day,start,end,kind="Custom"):
        return request(page,"shift",dict(person=pid,day=day,kind=kind,parts=[[start,end]]))

    def issue(week):
        manager(week)
        act(v,"publish")
        v.locator("#pubReason").fill("Fictional handover check")
        commit(v)
        return state()["ledger"]["publications"][-1]

    def cell(pid,day):
        navigate(reader,"/planner?week="+str(day//7))
        return staff.locator(".personrow").filter(has_text=names[pid]).locator("td").nth(day%7)

    def pay(pid):
        manager()
        tab(v,"payroll")
        v.locator("#payPerson").select_option(pid)

    def pdf(pid,rows,version=None):
        pay(pid)
        if version:
            tab_control(v, "handoverChoice").select_option(version)
        prepare_print(v)
        act(v,"printPay")
        text=printed(page,v)
        for week,expected in rows.items():
            assert_pdf_week(text,week,expected)

    def sign():
        pay(a)
        act(v,"closePay")
        commit(v)

    def unlock():
        pay(a)
        act(v,"unlockPay")
        v.locator("#unlockReason").fill("Fictional payroll review")
        commit(v)

    def correct(s,day,start,end):
        pay(s["person"])
        v.locator(f'[data-actual="{s["id"]}"]').click()
        v.locator("#actStart").fill(start)
        v.locator("#actEnd").fill(end)
        v.locator("#actualDay").select_option(str(day))
        v.locator("#adjustReason").fill("Factual duty confirmed")
        commit(v)

    def training(sid,week):
        manager(week)
        tab(v,"training")
        v.locator(f'[data-session="{sid}"]').first.click()

    def attend(sid,pid,week,mode="full",keep=None,times=None):
        training(sid,week)
        v.locator(f'[data-attend="{sid},{pid}"]').click()
        if keep:
            v.locator("#attDate").select_option(keep)
        v.locator("#attMode").select_option(mode)
        if times:
            v.locator("#attStart").fill(times[0])
            v.locator("#attEnd").fill(times[1])
        commit(v)

    def audit(action,pid,outcome="completed",ref=None,actor="rowan.ellis",day=None):
        dates={} if day is None else {"first":iso(day),"last":iso(day)}
        return audit_events(page,v,navigate,request,action,pid,outcome,actor,ref,**dates)

    decision("payrollWindow",start=0,length=4)
    case=sys.argv[2]
    if case=="premium":
        # An earlier issue and signature pay the Sunday plan; v2 records Monday work.
        duty=allocate(a,6,1200,0,"Late")
        allocate(b,7,840,1260,"Late")
        original_issue=issue(0)
        sign()
        pdf(a,{0:{4:4,10:4}},"4/1")
        unlock()
        correct(duty,7,"14:00","21:00")
        issue(1)
        for pid in [a,b]:
            expect(cell(pid,7)).to_contain_text("14:00–21:00")
        manager(1)
        v.locator('thead [data-day="7"]').click()
        for pid in [a,b]:
            expect(v.locator(".dayline").filter(has_text=names[pid])).to_contain_text("14:00–21:00")
        pdf(a,{0:{4:7,10:0},1:{4:0,10:0}})
        sign()
        pdf(a,{0:{4:7,10:0}},"4/2")
        pdf(b,{1:{4:7,10:0}},"4/2")
        pdf(a,{0:{4:4,10:4}},"4/1")
        assert original_issue in state()["ledger"]["publications"]
        audit("actual",a,ref=duty["id"])
        audit("View print payroll",a,ref="4/2")
    elif case=="reservation":
        allocate(a,27,1380,960)
        sid=decision("session",title="Independent training",day=28,mode="direct",credit=420,context="separate",people=[a])["session"]
        attend(sid,a,4)
        issue(4)
        sign()
        original=state()["ledger"]["closed"]
        manager(4)
        tab(v,"leave")
        act(v,"teamLeave")
        v.locator("#chooseLeaveStaff").select_option(a)
        v.locator("#leaveType").select_option("Compassionate leave")
        v.locator("#weekHours").fill("35")
        act(v,"commitDecision")
        expect(v.locator("#decisionError")).to_contain_text("27/12/2026")
        saved=state()
        assert not saved["ledger"].get("bookings") and saved["ledger"]["closed"]==original
        ids=[audit("booking",a,"blocked",day=day)[0]["id"] for day in [27,28]]
        assert ids[0]==ids[1]
        pdf(a,{3:{4:17}},"4/1")
        expect(cell(a,28)).to_contain_text("Independent training")
        decision("booking",person=b,category="Compassionate leave",week=4,weekMinutes=2100)
        decision("payrollWindow",start=4,length=4)
        sign()
        pdf(a,{0:{4:0,5:7,7:0}},"8/1")
        pdf(b,{0:{7:35}},"8/1")
        assert original in state()["ledger"]["periods"]
    elif case=="occurrence":
        sid=decision("session",title="First Aid",day=0,mode="timed",start=540,end=600,people=[a,b])["session"]
        attend(sid,a,0)
        original=issue(0)
        training(sid,0)
        v.locator("[data-editsession]").click()
        v.locator("#trTitle").fill("Fire Drill")
        v.locator("#trDay").fill(iso(7))
        v.locator(f'[name="trPeople"][value="{a}"]').uncheck()
        commit(v)
        attend(sid,a,1,keep="original")
        training(sid,1)
        v.locator("[data-editsession]").click()
        v.locator("#trDay").fill(iso(0))
        commit(v)
        training(sid,0)
        entry=state()["ledger"]["attendance"][sid+"-"+a]
        assert not entry["review"],"A detached, reconciled attendance should remain settled"
        attend(sid,b,0)
        issue(0)
        for pid,title in [(a,"First Aid"),(b,"Fire Drill")]:
            expect(cell(pid,0)).to_contain_text(title)
            manager()
            expect(v.locator(".personrow").filter(has_text=names[pid]).locator("td").first).to_contain_text(title)
            tab(v,"training")
            tab_control(v, "trainingStaff").select_option(pid)
            expect(v.locator(".listitem strong").first).to_have_text(title)
        sign()
        for pid in [a,b]:
            pdf(pid,{0:{1:1,5:1}},"4/1")
            audit("attendance",pid,ref=sid)
        assert original in state()["ledger"]["publications"]
    elif case=="second-only":
        parts=[[1200,1320],[75,195]]
        duty=request(page,"shift",dict(person=a,day=5,kind="Split",parts=parts,secondDayOffset=1))
        def adjust():
            pay(a)
            v.locator(f'[data-actual="{duty["id"]}"]').click()
        adjust()
        v.locator("#actualDay").select_option("6")
        v.locator("#actualSecondDay").select_option("1")
        v.locator("#adjustReason").fill("Both duties moved one date")
        commit(v)
        original=issue(0)
        adjust()
        v.locator("#actStart").fill("")
        v.locator("#actEnd").fill("")
        v.locator("#adjustReason").fill("Only the Monday duty was worked")
        commit(v)
        adjust()
        expect(v.locator("#actStart")).to_have_value("")
        expect(v.locator("#actStart2")).to_have_value("01:15")
        expect(v.locator("#actualDay")).to_have_value("6")
        expect(v.locator("#actualSecondDay")).to_have_value("1")
        manager()
        issue(0)
        issue(1)
        expect(cell(a,6)).not_to_contain_text("20:00")
        expect(cell(a,7)).to_contain_text("01:15–03:15")
        pdf(a,{0:{4:2,10:0},1:{4:0}})
        sign()
        pdf(a,{0:{4:2,10:0},1:{4:0}},"4/1")
        audit("actual",a,ref=duty["id"],day=7)
        assert original in state()["ledger"]["publications"]
    elif case=="precision":
        day=10
        codes={}
        for pid,minutes in [(a,60),(b,120)]:
            sid=decision("session",title="Separate factual minutes "+pid,day=day,mode="direct",context="separate",credit=minutes,people=[pid])["session"]
            codes[pid]=sid
            if pid==a:
                attend(sid,pid,1)
            for start,end,category in [(0,720,"Sick leave"),(780,0,"Compassionate leave")]:
                shift=allocate(pid,day,start,end)
                pay(pid)
                v.locator(f'[data-actual="{shift["id"]}"]').click()
                v.locator("#category").select_option(category)
                v.locator("#adjustReason").fill("Disposable attendance confirmation")
                commit(v)
            if pid==a:
                pay(pid)
                expect(v.locator('[data-action="closePay"]')).to_be_enabled()
            else:
                attend(sid,pid,1)
        pay(b)
        expect(v.locator('[data-action="closePay"]')).to_be_disabled()
        v.locator("#pendingTraining summary").click()
        for text in [names[b],"120 minutes attended","60 minutes available"]:
            expect(v.locator("#pendingTraining")).to_contain_text(text)
        attend(codes[b],b,1,mode="partial",times=("12:00","13:01"))
        saved=state()
        assert "13:00–13:01" in decision("close",422,start=0,weeks=4)["error"]
        assert state()==saved
        attend(codes[b],b,1,mode="partial",times=("12:00","13:00"))
        issue(1)
        expect(cell(b,day)).to_contain_text("12:00–13:00")
        expect(cell(b,day)).not_to_contain_text("Compassionate")
        for version in [None,"4/1"]:
            if version:
                sign()
            for pid in [a,b]:
                pdf(pid,{1:{1:24,4:0,5:1,7:11,9:12}},version)
        audit("attendance",b,ref=codes[b],day=day)
    elif case=="journey":
        # Independently predicted from clock minutes on a new payroll window.
        length=5 if page.url.startswith("file:") else 4
        end=length*7
        decision("payrollWindow",start=0,length=length)
        decision("target",day=8,band="Early",counts={"Registered nurse":1})
        first=allocate(a,8,450,870,"Early")
        backup=allocate(b,8,450,870,"Early")
        before=issue(1)
        for s,host,view,finish in [(first,page,v,"12:17"),(backup,second,other,"12:08")]:
            manager(1,host,view)
            view.locator(f'[data-edit="{s["id"]}"]').first.click()
            view.locator("#end0").fill(finish)
            expect(view.locator("#impact")).to_contain_text("minimum is met")
        act(other,"save")
        expect(other.locator("#drawer")).to_be_hidden()
        saved=state()
        act(v,"save")
        expect(v.locator("#error")).to_contain_text("Review the updated cover")
        expect(v.locator("#impact")).to_contain_text("12:17–14:30")
        assert state()==saved
        act(v,"save")
        expect(v.locator("#drawer")).to_be_hidden()
        # Give a different RN a five-minute worked start and record the remainder as sick.
        c="MH003"
        early=allocate(c,9,450,870,"Early")
        manager(1)
        v.locator(f'[data-edit="{early["id"]}"]').first.click()
        v.locator("[data-sickness]").click()
        v.locator("#sickMode").select_option("left")
        v.locator("#sickTime").fill("07:35")
        commit(v)
        manager(1)
        tab(v,"leave")
        act(v,"teamLeave")
        v.locator("#chooseLeaveStaff").select_option(b)
        v.locator("#leaveType").select_option("Annual leave")
        v.locator("#weekHours").fill("8.25")
        v.locator("#keepWeekShifts").check()
        commit(v)
        pub=issue(1)
        assert before in state()["ledger"]["publications"]
        assert [(g["start"],g["end"]) for g in pub["gaps"] if g["day"]==8]==[(737,870)]
        assert [(g["start"],g["end"]) for g in pub["gaps"] if g["day"]==9]==[(455,870)]
        expect(cell(a,8)).to_contain_text("07:30–12:17")
        expect(cell(b,8)).to_contain_text("07:30–12:08")
        expect(cell(c,9)).to_contain_text("07:30–07:35")
        expect(cell(c,9)).not_to_contain_text("sick",ignore_case=True)
        for day,interval in [(8,"12:17–14:30"),(9,"07:35–14:30")]:
            manager(1)
            v.locator(f'thead [data-day="{day}"]').click()
            expect(v.locator(".issue-card").filter(has_text=interval).first).to_contain_text("0 of 1")
            manager(1)
            tab(v,"checks")
            expect(v.locator(".issue-card").filter(has_text=interval).first).to_be_visible()
        night=allocate(a,end-1,1397,131,"Night")
        sid=decision("session",title="Boundary workshop",day=end,mode="timed",start=60,end=68,context="on",people=[a])["session"]
        attend(sid,a,length)
        issue(length-1)
        issue(length)
        expect(cell(a,end-1)).to_contain_text("23:17–01:00 / 01:08–02:11")
        expect(cell(a,end)).to_contain_text("Boundary workshop")
        expect(cell(a,end)).to_contain_text("01:00–01:08")
        for version in [None,f"{length}/1"]:
            if version:
                sign()
            pdf(a,{1:{1:4.75,4:4.75},length-1:{1:2.75,4:2.75,10:2.75}},version)
            pdf(b,{1:{1:13,4:4.75,6:8.25}},version)
            pdf(c,{1:{1:7,4:0,9:7}},version)
        signed=state()["ledger"]["closed"]
        decision("payrollWindow",start=length,length=4)
        sign()
        pdf(a,{0:{1:0.25,4:0,5:0.25,10:0}},f"{length+4}/1")
        assert signed in state()["ledger"]["periods"]
        assert len(audit("Edit shift",a,"blocked",first["id"]))==1
        assert len(audit("Edit shift",a,ref=first["id"]))==1
        assert len(audit("Edit shift",b,ref=backup["id"],actor="fixture.signer"))==1
        audit("booking",c,ref=early["id"])
        audit("attendance",a,ref=sid,day=end)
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
