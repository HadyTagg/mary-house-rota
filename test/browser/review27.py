"""Date edits, period ownership and five-minute absences on disposable rota records."""
from tab_controls import tab_control
import json
import sys
from pathlib import Path
from playwright.sync_api import expect, sync_playwright
from findings import act, commit, disposable_server, launch_browser, tab
from handover_pdf import assert_pdf_week, prepare_print, printed
from review13 import iso, with_accounts
from review15 import audit_events


def workflows(page,v,second,other,reader,staff,navigate,request,decision):
    a,b,c="MH001","MH002","MH003"
    def state():
        return request(page,"rota")
    names={p["id"]:p["name"] for p in state()["people"]}
    case=sys.argv[2]
    def manager(week=0,host=page,view=v):
        navigate(host,"/manager?week="+str(week))
        expect(view.locator(".personrow").first).to_be_visible()
    def duty(pid,day,start,end,kind="Custom"):
        return request(page,"shift",dict(person=pid,day=day,kind=kind,parts=[[start,end]]))
    def pay(pid,version=None):
        manager()
        tab(v,"payroll")
        v.locator("#payPerson").select_option(pid)
        if version:
            tab_control(v, "handoverChoice").select_option(version)
    def pdf(pid,week,cols,version=None):
        pay(pid,version)
        prepare_print(v)
        act(v,"printPay")
        text=printed(page,v)
        assert names[pid] in text
        assert_pdf_week(text,week,cols)
    def sign():
        pay(a)
        act(v,"closePay")
        commit(v)
    def issue(week):
        manager(week)
        act(v,"publish")
        v.locator("#pubReason").fill("Fictional manager handover")
        commit(v)
        return state()["ledger"]["publications"][-1]
    def cell(pid,day):
        navigate(reader,"/planner?week="+str(day//7))
        return staff.locator(".personrow").filter(has_text=names[pid]).locator("td").nth(day%7)
    def dayview(day):
        manager(day//7)
        v.locator(f'thead [data-day="{day}"]').click()
    def adjust(s,category="Care worked",date=None,start=None,end=None):
        pay(s["person"])
        v.locator(f'[data-actual="{s["id"]}"]').click()
        v.locator("#category").select_option(category)
        if start:
            v.locator("#actStart").fill(start)
            v.locator("#actEnd").fill(end)
            v.locator("#actualDay").select_option(str(date))
        v.locator("#adjustReason").fill("Fictional confirmed record")
        commit(v)
    def course(sid,day):
        manager(day//7)
        tab(v,"training")
        v.locator(f'[data-session="{sid}"]').first.click()
    def attendance(sid,pid,day):
        course(sid,day)
        v.locator(f'[data-attend="{sid},{pid}"]').click()
    def book(title,day,people,start=540,end=600):
        return decision("session",title=title,day=day,people=people,mode="timed",start=start,end=end)["session"]
    def reschedule(sid,day,newday,remove=None):
        course(sid,day)
        v.locator("[data-editsession]").click()
        v.locator("#trDay").fill(iso(newday))
        if remove:
            v.locator(f'[name="trPeople"][value="{remove}"]').uncheck()
        commit(v)
    def audit(action,pid,ref=None,day=None,outcome="completed",actor="rowan.ellis"):
        dates={} if day is None else {"first":iso(day),"last":iso(day)}
        return audit_events(page,v,navigate,request,action,pid,outcome,actor,ref,**dates)

    decision("payrollWindow",start=0,length=4)
    if case=="attendance-date":
        sid=book("Practice session",1,[a,b,c])
        duty(a,8,450,870,"Early")
        decision("target",day=8,band="Early",counts={"Registered nurse":1})
        for pid in (a,b,c):
            attendance(sid,pid,1)
            v.locator("#attMode").select_option("absent" if pid!=b else "partial")
            if pid==b:
                v.locator("#attStart").fill("09:12")
                v.locator("#attEnd").fill("09:42")
            if pid==c:
                v.locator("#override").fill("0.25")
                v.locator("#paidReason").fill("Authorised payment for course cancellation")
            commit(v)
        old=issue(0)
        reschedule(sid,1,8)
        # Date last for a documented absence and for factual partial attendance.
        for pid in (a,b,c):
            attendance(sid,pid,8)
            v.locator("#attDate").select_option("new")
            if pid==b and v.locator("#attMode").input_value()=="partial":
                expect(v.locator("#attStart")).to_have_value("09:12")
                expect(v.locator("#attEnd")).to_have_value("09:42")
            if pid==c:  # Date first, then explicitly confirm the authorised paid absence.
                v.locator("#attMode").select_option("absent")
            commit(v)
        pub=issue(1)
        ledger=state()["ledger"]
        result=[(ledger["attendance"][sid+"-"+pid]["attended"],ledger["attendance"][sid+"-"+pid]["paid"]) for pid in (a,b,c)]
        sign()
        print("Recorded and paid minutes after date selection:",result,flush=True)
        if result[0][0]:
            pdf(a,1,{4:6,5:1},"4/1")
        assert result==[(0,0),(30,30),(0,15)],result
        assert not any(g["day"]==8 and g["role"]=="Registered nurse" for g in pub["gaps"])
        expect(cell(a,8)).to_contain_text("07:30–14:30")
        expect(cell(a,8)).not_to_contain_text("Attended")
        expect(cell(b,8)).to_contain_text("09:12–09:42")
        assert old in state()["ledger"]["publications"]
        dayview(8)
        expect(v.locator(".dayline").filter(has_text=names[a])).to_contain_text("07:30–14:30")
        pdf(a,1,{4:7,5:0},"4/1")
        pdf(b,1,{4:0,5:0.5},"4/1")
        pdf(c,1,{4:0,5:0.25},"4/1")
        audit("attendance",a,sid,8)
        sid=book("New timing control",29,[b],720,780)
        attendance(sid,b,29)
        v.locator("#attMode").select_option("partial")
        v.locator("#attStart").fill("12:05")
        v.locator("#attEnd").fill("12:32")
        commit(v)
        decision("session",id=sid,title="New timing control",day=30,people=[b],mode="timed",start=900,end=960)
        attendance(sid,b,30)
        saved=state()
        v.locator("#attDate").select_option("new")
        expect(v.locator("#attMode")).to_have_value("partial")
        expect(v.locator("#attHint")).to_contain_text("within the booked session")
        act(v,"commitDecision")
        expect(v.locator("#decisionError")).to_contain_text("within the booked session")
        assert state()==saved
        v.locator("#attStart").fill("15:05")
        v.locator("#attEnd").fill("15:32")
        commit(v)
        assert state()["ledger"]["attendance"][sid+"-"+b]["attendedInterval"]==[905,932]
    elif case=="detached-lock":
        sid=book("First Aid practice",2,[a,b])
        attendance(sid,a,2)
        commit(v)
        old=issue(0)
        reschedule(sid,2,29,remove=a)
        attendance(sid,a,29)
        v.locator("#attDate").select_option("original")
        commit(v)
        sign()
        locked=state()["ledger"]["closed"]
        retained=state()["ledger"]["attendance"][sid+"-"+a]
        course(sid,29)
        if not v.locator("[data-editsession]").count():
            print("Open group has no Amend action; server says",decision("session",422,id=sid,day=30,title="Open First Aid",people=[b],mode="timed",start=540,end=600)["error"],flush=True)
        expect(v.locator("[data-editsession]")).to_be_visible()
        expect(v.locator("[data-deletesession]")).to_have_count(0)
        v.locator("[data-editsession]").click()
        v.locator("#trTitle").fill("Open First Aid")
        v.locator("#trDay").fill(iso(30))
        commit(v)
        # Reattaching the person with signed attendance must still be refused.
        course(sid,30)
        v.locator("[data-editsession]").click()
        v.locator(f'[name="trPeople"][value="{a}"]').check()
        expect(v.locator('[data-action="commitDecision"]')).to_be_disabled()
        # Moving only the current attendee into a signed week is a different attempt.
        blocked=decision("session",422,id=sid,title="Open First Aid",day=4,people=[b],mode="timed",start=540,end=600)
        assert "locked" in blocked["error"].lower()
        result=audit("session",b,sid,4,outcome="blocked")[0]
        assert json.loads(result["people"])==[b]
        outside=request(page,"audit",dict(action="session",person=a,outcome="blocked",q=sid,first=iso(2),last=iso(2),export=True))
        assert all(row["id"]!=result["id"] for row in outside["rows"])
        before=state()
        assert "locked" in decision("session",422,id=sid,title="Open First Aid",day=30,people=[a,b],mode="timed",start=540,end=600)["error"].lower()
        assert "unlock" in decision("deleteTraining",422,id=sid,reason="Fictional control")["error"].lower()
        assert state()==before
        attendance(sid,b,30)
        commit(v)
        issue(4)
        expect(cell(a,2)).to_contain_text("First Aid practice")
        expect(cell(b,30)).to_contain_text("Open First Aid")
        decision("payrollWindow",start=4,length=4)
        sign()
        pdf(a,0,{5:1},"4/1")
        pdf(b,0,{5:1},"8/1")
        after=state()["ledger"]
        assert retained==after["attendance"][sid+"-"+a] and locked in after["periods"] and old in after["publications"]
        audit("session",b,sid,30)
        audit("session",a,sid,2,outcome="blocked")
    elif case=="separate-lock":
        duty(a,27,1380,120,"Night")
        sid=decision("session",title="Separate learning",day=28,people=[a],mode="direct",credit=60,context="separate")["session"]
        sign()
        course(sid,28)
        v.locator("[data-editsession]").click()
        v.locator("#trTitle").fill("Separate practice")
        if v.locator('[data-action="commitDecision"]').is_disabled():
            print("Form says:",v.locator("#decisionError").inner_text(),flush=True)
            decision("session",id=sid,title="Separate practice",day=28,people=[a],mode="direct",credit=60)
            assert False,"The server accepted the same booking amendment that the form refused"
        commit(v)
        attendance(sid,a,28)
        commit(v)
        decision("payrollWindow",start=4,length=4)
        issue(4)
        sign()
        pdf(a,3,{4:3,5:0},"4/1")
        pdf(a,0,{4:0,5:1},"8/1")
        expect(cell(a,28)).to_contain_text("Separate practice")
        audit("session",a,sid,28)
    elif case=="publication-week":
        s=duty(a,6,1230,0,"Night")
        old=issue(0)
        adjust(s,date=7,start="11:00",end="15:00")
        current=issue(1)
        agreement=dict(person=a,**{"from":7},to=13,days=list(range(7)),kinds=["Early"],firm=True,start=None,end=None,limit=None,maxShifts=None,notes="")
        decision("agreement",**agreement)
        manager(0)
        act(v,"publish")
        warning=v.locator("#drawer .impact").all_text_contents()
        print("Earlier publish dialog:",warning,flush=True)
        if any("Firm restriction" in text for text in warning):
            assert "Firm restriction" in decision("publish",422,week=0,reason="Fictional source week")["error"]
        assert not any("Firm restriction" in text for text in warning)
        v.locator("#pubReason").fill("Issue corrected times")
        commit(v)
        expect(cell(a,6)).not_to_contain_text("20:30")
        manager(1)
        act(v,"publish")
        expect(v.locator("#drawer .impact").first).to_contain_text("11:00–15:00")
        act(v,"commitDecision")
        expect(v.locator("#decisionError")).to_contain_text("Firm restriction")
        assert state()["ledger"]["publications"][-2]==current
        expect(cell(a,7)).to_contain_text("11:00–15:00")
        agreement.update(id=state()["ledger"]["agreements"][0]["id"],firm=False)
        decision("agreement",**agreement)
        assert not issue(0)["warnings"]
        assert any("Preference" in x["text"] for x in issue(1)["warnings"])
        sign()
        pdf(a,0,{4:4},"4/1")
        pdf(a,1,{4:0},"4/1")
        assert old in state()["ledger"]["publications"]
        audit("actual",a,s["id"],7)
    elif case=="training-day":
        s=duty(a,6,1230,0,"Night")
        adjust(s,date=7,start="09:00",end="10:00")
        duty(b,7,540,600)
        decision("target",day=7,band="Daily",counts={"Registered nurse":1})
        sid=book("Manual handling practice",7,[a,b])
        for pid in (a,b):
            attendance(sid,pid,7)
            commit(v)
        pub=issue(1)
        dayview(7)
        rows=v.locator(".dayline")
        print("Day view staff during full training:",rows.all_text_contents(),flush=True)
        for pid in (a,b):
            line=rows.filter(has_text=names[pid])
            expect(line).to_contain_text("No confirmed interval of floor cover · Duty 09:00–10:00 affected by training")
            expect(line).not_to_contain_text("Carry-in")
        assert any(g["band"]=="Daily" and g["day"]==7 and g["have"]==0 for g in pub["gaps"])
        for pid in (a,b):
            expect(cell(pid,7)).to_contain_text("Manual handling practice")
        pdf(a,1,{4:0,5:1})
        sign()
        pdf(a,0,{4:0},"4/1")
        pdf(a,1,{4:0,5:1},"4/1")
        pay(a,"4/1")
        act(v,"unlockPay")
        v.locator("#unlockReason").fill("Fictional attendance")
        commit(v)
        attendance(sid,a,7)
        v.locator("#attMode").select_option("partial")
        v.locator("#attStart").fill("09:01")
        v.locator("#attEnd").fill("10:00")
        commit(v)
        dayview(7)
        expect(v.locator(".dayline").filter(has_text=names[a])).to_contain_text("09:00–09:01")
        issue(1)
        expect(cell(a,7)).to_contain_text("09:00–09:01")
        sign()
        pdf(a,1,{4:0,5:1},"4/2")
        audit("attendance",a,sid,7)
    elif case=="zero-leave":
        old=issue(1)
        decision("target",day=8,band="Early",counts={"Registered nurse":1})
        for pid,category,day in [(a,"Compassionate leave",8),(b,"Maternity leave",9)]:
            s=duty(pid,day,450,455)
            # Confirm that these five minutes were taken off via Payroll.
            adjust(s,category)
            manager(1)
            tab(v,"leave")
            tab_control(v, "leaveStaff").select_option(pid)
            items=v.locator(".listitem").filter(has_text=names[pid])
            print(category,"leave rows:",items.count(),flush=True)
            expect(items).to_contain_text(category)
            expect(items).to_contain_text("0 h")
            audit("actual",pid,s["id"],day)
        # Compare an eight-minute Payroll record and a five-minute booking through Leave.
        control=duty(c,10,450,458)
        adjust(control,"Maternity leave")
        another=duty(a,11,450,455)
        decision("booking",person=a,category="Compassionate leave",rows=[dict(shift=another["id"],day=11,start=450,end=455,useDutyTimes=True)])
        for pid,count,hours in [(a,2,"0 h"),(c,1,"0.25 h")]:
            manager(1)
            tab(v,"leave")
            tab_control(v, "leaveStaff").select_option(pid)
            expect(v.locator(".listitem").filter(has_text=names[pid])).to_have_count(count)
            expect(v.locator(".leave-total strong")).to_have_text(hours)
        issue(1)
        expect(cell(a,8)).to_contain_text("Unavailable")
        expect(cell(b,9)).not_to_contain_text("Maternity")
        sign()
        for pid,col in [(a,7),(b,8)]:
            pdf(pid,1,{1:0,4:0,col:0},"4/1")
            manager(1)
            tab(v,"leave")
            tab_control(v, "leaveStaff").select_option(pid)
            expect(v.locator(".listitem").filter(has_text=names[pid]).first).to_contain_text("Signed off")
        pdf(c,1,{1:0.25,4:0,8:0.25},"4/1")
        assert old in state()["ledger"]["publications"]
    elif case=="journey":
        length=5 if page.url.startswith("file:") else 4
        end=length*7
        decision("payrollWindow",start=0,length=length)
        decision("target",day=15,band="Early",counts={"Registered nurse":1})
        first=duty(a,15,450,870,"Early")
        cover=duty(b,15,450,870,"Early")
        previous=issue(2)
        for item,host,view,finish in [(first,page,v,"13:04"),(cover,second,other,"12:12")]:
            manager(2,host,view)
            view.locator(f'[data-edit="{item["id"]}"]').first.click()
            view.locator("#end0").fill(finish)
            expect(view.locator("#impact")).to_contain_text("minimum is met")
        act(other,"save")
        expect(other.locator("#drawer")).to_be_hidden()
        saved=state()
        act(v,"save")
        expect(v.locator("#error")).to_contain_text("Review the updated cover")
        expect(v.locator("#impact")).to_contain_text("13:04–14:30")
        assert saved==state()
        act(v,"save")
        expect(v.locator("#drawer")).to_be_hidden()
        sick=duty(c,16,450,870,"Early")
        manager(2)
        v.locator(f'[data-edit="{sick["id"]}"]').first.click()
        v.locator("[data-sickness]").click()
        v.locator("#sickTime").fill("08:08")
        commit(v)
        manager(2)
        tab(v,"leave")
        act(v,"teamLeave")
        v.locator("#chooseLeaveStaff").select_option(b)
        v.locator("#leaveType").select_option("Annual leave")
        v.locator("#weekHours").fill("6.25")
        v.locator("#keepWeekShifts").check()
        commit(v)
        pub=issue(2)
        for day,at in [(15,784),(16,488)]:
            assert [(g["start"],g["end"],g["have"]) for g in pub["gaps"] if g["day"]==day]==[(at,870,0)]
            dayview(day)
            expect(v.locator(".issue-card").first).to_contain_text("0 of 1")
        manager(2)
        tab(v,"checks")
        expect(v.locator(".issue-card").filter(has_text="13:04–14:30").first).to_be_visible()
        expect(cell(c,16)).to_contain_text("07:30–08:08")
        expect(cell(c,16)).not_to_contain_text("sick",ignore_case=True)
        expect(cell(b,15)).to_contain_text("07:30–12:12")
        decision("target",day=end-1,band="Night",counts={"Registered nurse":1})
        duty(a,end-1,1426,204,"Night")
        sid=book("Overnight equipment practice",end,[a],127,139)
        attendance(sid,a,end)
        commit(v)
        issue(length-1)
        issue(length)
        expect(cell(a,end-1)).to_contain_text("23:46–02:07 / 02:19–03:24")
        expect(cell(a,end)).to_contain_text("Overnight equipment practice")
        dayview(end)
        line=v.locator(".dayline").filter(has_text=names[a])
        expect(line).to_contain_text("Carry-in")
        expect(line).to_contain_text("00:00–02:07 / 02:19–03:24")
        expect(v.locator(".issue-card").filter(has_text="02:07–02:19").first).to_contain_text("0 of 1")
        # 218 elapsed minutes, less 12 training, rounds to 210 care. Training rounds to 15.
        for version in [None,f"{length}/1"]:
            if version:
                sign()
            pdf(a,2,{1:5.5,4:5.5},version)
            pdf(a,length-1,{4:3.5,5:0,10:3.5},version)
            pdf(b,2,{1:11,4:4.75,6:6.25},version)
            pdf(c,2,{1:7,4:0.75,9:6.25},version)
        frozen=state()["ledger"]["closed"]
        decision("payrollWindow",start=length,length=4)
        sign()
        pdf(a,0,{1:0.25,4:0,5:0.25},f"{length+4}/1")
        ledger=state()["ledger"]
        assert frozen in ledger["periods"] and previous in ledger["publications"]
        assert len(audit("Edit shift",a,first["id"],outcome="blocked"))==1
        assert len(audit("Edit shift",a,first["id"]))==1
        assert len(audit("Edit shift",b,cover["id"],actor="fixture.signer"))==1
        audit("attendance",a,sid,end)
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
