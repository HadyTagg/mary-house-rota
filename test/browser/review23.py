"""Training capacity, Friday premium, dated agreements, role selection and pickup consent."""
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

    def manager(w=0):
        navigate(page,"/manager?week="+str(w))
        expect(v.locator(".personrow").first).to_be_visible()

    def new(pid,day,kind,start,end):
        return request(page,"shift",dict(person=pid,day=day,kind=kind,parts=[[start,end]]))

    def edit_new(pid,day,kind,start,end):
        manager(day//7)
        act(v,"add")
        v.locator("#quickPerson").select_option(pid)
        v.locator("#quickDay").fill(iso(day))
        act(v,"quickDetails")
        v.locator("#kind").select_option(kind)
        v.locator("#start0").fill(start)
        v.locator("#end0").fill(end)

    def issue(w=0):
        manager(w)
        act(v,"publish")
        v.locator("#pubReason").fill("Fictional issue")
        commit(v)
        return state()["ledger"]["publications"][-1]

    def cell(pid,day,role=None):
        navigate(reader,"/planner?week="+str(day//7))
        if role:
            staff.locator("#role").select_option(role)
        return staff.locator(".personrow").filter(has_text=names[pid]).locator("td").nth(day%7)

    def pay(pid):
        manager()
        tab(v,"payroll")
        v.locator("#payPerson").select_option(pid)

    def pdf(pid,values,version=None):
        pay(pid)
        if version:
            tab_control(v, "handoverChoice").select_option("4/"+str(version))
        prepare_print(v)
        act(v,"printPay")
        assert_pdf_week(printed(page,v),0,values)

    def sign():
        pay("MH001")
        act(v,"closePay")
        commit(v)

    def audit(action,pid=None,outcome="completed",record=None):
        return audit_events(page,v,navigate,request,action,pid,outcome,"rowan.ellis",record)

    def training(sid):
        manager()
        tab(v,"training")
        v.locator(f'[data-session="{sid}"]').first.click()

    decision("payrollWindow",start=0,length=4)
    case=sys.argv[2]
    if case=="separate":
        for pid,first in [("MH001",True),("MH002",False)]:
            if first:
                new(pid,0,"Custom",480,0)
            sid=decision("session",people=[pid],day=0,title="Retained workshop "+pid,mode="direct",context="separate",credit=60)["session"]
            training(sid)
            v.locator("[data-editsession]").click()
            v.locator("#trHrs").fill("9")
            commit(v)
            training(sid)
            v.locator(f'[data-attend="{sid},{pid}"]').click()
            v.locator("#attMode").select_option("full")
            commit(v)
            if not first:
                new(pid,0,"Custom",480,0)
            training(sid)
            expect(v.locator("#drawer .impact").first).to_contain_text("540 minutes attended, 480 minutes available")
            pay(pid)
            expect(v.locator('[data-action="closePay"]')).to_be_disabled()
            assert "outside confirmed care" in decision("close",422,start=0,weeks=4)["error"]
            training(sid)
            v.locator(f'[data-attend="{sid},{pid}"]').click()
            v.locator("#attMode").select_option("partial")
            v.locator("#attStart").fill("00:00")
            v.locator("#attEnd").fill("08:00")
            commit(v)
            pdf(pid,{1:24,4:16,5:8})
            audit("attendance",pid,record=sid)
        for pid,mode in [("MH003","absent"),("MH004","full")]:
            new(pid,0,"Custom",480,0)
            sid=decision("session",people=[pid],day=0,title="Control "+pid,mode="timed",start=540,end=600,context="on")["session"]
            decision("attendance",person=pid,session=sid,attendanceMode=mode,paid=60,reason="Authorised training payment")
        issue()
        for pid in ["MH001","MH002"]:
            slot=cell(pid,0)
            for t in ["Attended","00:00–08:00","08:00–00:00"]:
                expect(slot).to_contain_text(t)
        sign()
        for pid in ["MH001","MH002"]:
            pdf(pid,{1:24,4:16,5:8},1)
        pdf("MH003",{4:16,5:1},1)
        pdf("MH004",{4:15,5:1},1)
    elif case=="weekend":
        s=new("MH001",3,"Custom",1380,60)
        new("MH002",4,"Custom",840,1020)
        pay("MH001")
        v.locator(f'[data-actual="{s["id"]}"]').click()
        v.locator("#actStart").fill("14:00")
        v.locator("#actEnd").fill("17:00")
        v.locator("#actualDay").select_option("4")
        v.locator("#adjustReason").fill("Friday duty confirmed")
        commit(v)
        issue()
        for pid in ["MH001","MH002"]:
            expect(cell(pid,4)).to_contain_text("14:00–17:00")
            pdf(pid,{4:3,10:3})
        sign()
        for pid in ["MH001","MH002"]:
            pdf(pid,{4:3,10:3},1)
        old=state()["ledger"]["closed"]
        pay("MH001")
        act(v,"unlockPay")
        v.locator("#unlockReason").fill("Correct effective Late start")
        commit(v)
        decision("shiftTimes",day=4,times={"Early":[450,870],"Late":[855,1260],"Night":[1230,480],"Long day":[450,1260]})
        for pid in ["MH001","MH002"]:
            pdf(pid,{4:3,10:2.75})
        sign()
        for pid in ["MH001","MH002"]:
            pdf(pid,{4:3,10:2.75},2)
        pdf("MH001",{4:3,10:3},1)
        assert old==state()["ledger"]["periods"][0]
        audit("actual","MH001",record=s["id"])
    elif case=="limits":
        for pid,first,hours in [("MH001",4,False),("MH002",3,False),("MH003",4,True),("MH004",3,True)]:
            rule=dict(person=pid,to=10,days=list(range(7)),kinds=["Early"],start=None,end=None,
                      limit=420 if hours else None,maxShifts=None if hours else 1,firm=True,notes="",**{"from":4})
            decision("agreement",**rule)
            missing=7-first
            new(pid,first,"Early",450,877)
            issue()
            before=state()
            edit_new(pid,missing,"Early","07:30","14:37")
            act(v,"save")
            expect(v.locator("#error")).to_contain_text("weekly limit")
            assert state()==before
            expect(cell(pid,first)).to_contain_text("07:30–14:37")
            if pid=="MH003":
                # Move/copy source precedes the agreement. A different person's source shift copies first.
                new("MH020",-6,"Early",450,870)
                source=new(pid,missing-7,"Early",450,877)
                before=state()
                manager(-1)
                v.locator(f'[data-edit="{source["id"]}"]').first.click()
                v.locator("#when").fill(iso(missing))
                act(v,"save")
                expect(v.locator("#error")).to_contain_text("weekly limit")
                manager(-1)
                act(v,"copyWeek")
                v.locator("#copyTo").fill(iso(0))
                act(v,"commitDecision")
                expect(v.locator("#decisionError")).to_contain_text("weekly limit")
                assert state()==before
            rule.update(firm=False,id=next(a["id"] for a in state()["ledger"]["agreements"] if a["person"]==pid))
            decision("agreement",**rule)
            edit_new(pid,missing,"Early","07:30","14:37")
            expect(v.locator("#impact")).to_contain_text("Preference")
            act(v,"save")
            expect(v.locator("#drawer")).to_be_hidden()
            result=issue()
            assert any(not w["firm"] for w in result["warnings"])
            decision("agreement",**dict(rule,firm=True))
            assert "weekly limit" in decision("publish",422,week=0,reason="Review")["error"]
            assert state()["ledger"]["publications"][-1]==result
            decision("agreement",**rule)
        audit("copyWeek",outcome="blocked")
    elif case=="roles":
        for pid,role_first in [("MH013",True),("MH014",False)]:
            new(pid,0,"Early",450,870)
            manager()
            tab(v,"staff")
            v.locator(f'[data-profile="{pid}"]').click()
            chooser=v.locator("#staffRole")
            expect(chooser).to_have_value("Support worker")
            if role_first:
                chooser.select_option("Registered nurse")
            v.locator("#roleDay").fill(iso(7))
            if not role_first:
                chooser.select_option("Registered nurse")
            expect(chooser).to_have_value("Registered nurse")
            commit(v)
            new(pid,7,"Early",450,870)
        decision("target",day=7,band="Early",counts={"Registered nurse":2})
        issue()
        current=issue(1)
        assert not any(g["role"]=="Registered nurse" and g["day"]==7 for g in current["gaps"])
        for pid in ["MH013","MH014"]:
            expect(cell(pid,0,"Support Worker")).to_contain_text("07:30–14:30")
            expect(cell(pid,7,"Registered Nurse")).to_contain_text("07:30–14:30")
            audit("profile",pid)
    elif case=="pickup":
        for pid,start,clock,finish,leave in [("MH001",865,"14:25","17:25",0),("MH002",860,"14:20","17:20",.25)]:
            original=new(pid,0,"Early",450,870)
            manager()
            tab(v,"leave")
            act(v,"teamLeave")
            v.locator("#chooseLeaveStaff").select_option(pid)
            v.locator("#leaveType").select_option("Annual leave")
            v.locator("#leaveDateMode").select_option("dates")
            v.locator("#leaveFrom").fill(iso(0))
            v.locator("#leaveTo").fill(iso(0))
            v.locator("#leaveChoice0").select_option("off")
            v.locator("#ls0").fill(clock)
            v.locator("#le0").fill("14:30")
            expect(v.locator("#lh0")).to_have_value(str(leave))
            commit(v)
            before=state()
            edit_new(pid,0,"Custom",clock,finish)
            seen=[]
            def consent(dialog):
                seen.append(dialog.message)
                if len(seen)==1:
                    dialog.dismiss()
                else:
                    dialog.accept()
            page.on("dialog",consent)
            act(v,"save")
            assert len(seen)==1 and "annual leave" in seen[0] and state()==before
            act(v,"save")
            expect(v.locator("#drawer")).to_be_hidden()
            page.remove_listener("dialog",consent)
            assert len(seen)==2
            assert len([s for s in state()["shifts"] if s["person"]==pid])==2
            manager()
            v.locator('thead [data-day="0"]').click()
            lines=v.locator(".dayline").filter(has_text=names[pid])
            expect(lines.first).to_contain_text(clock)
            issue()
            slot=cell(pid,0)
            expect(slot).to_contain_text("07:30–"+clock)
            expect(slot).to_contain_text(clock+"–"+finish)
            pdf(pid,{4:10-leave,6:leave})
            audit("booking",pid,record=original["id"])
        sign()
        pdf("MH001",{1:10,4:10,6:0},1)
        pdf("MH002",{1:10,4:9.75,6:.25},1)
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
