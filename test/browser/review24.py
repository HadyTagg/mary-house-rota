"""Effective-date forms, attendance and cover on fictional PostgreSQL and phone accounts."""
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
    rn="MH001"
    def manager(w=0):
        navigate(page,"/manager?week="+str(w))
        expect(v.locator(".personrow").first).to_be_visible()

    def allocate(pid,day,parts,kind="Custom",**fields):
        return request(page,"shift",dict(person=pid,day=day,kind=kind,parts=parts,**fields))

    def issue(w=0):
        manager(w)
        act(v,"publish")
        v.locator("#pubReason").fill("Fictional publication")
        commit(v)
        return state()["ledger"]["publications"][-1]

    def cell(pid,day):
        navigate(reader,"/planner?week="+str(day//7))
        return staff.locator(".personrow").filter(has_text=names[pid]).locator("td").nth(day%7)

    def day_view(day):
        manager(day//7)
        v.locator(f'thead [data-day="{day}"]').click()

    def pay(pid=rn):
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
        for index,expected in rows.items():
            assert_pdf_week(text,index,expected)

    def sign():
        pay()
        act(v,"closePay")
        commit(v)

    def unlock():
        pay()
        act(v,"unlockPay")
        v.locator("#unlockReason").fill("Fictional attendance correction")
        commit(v)

    def adjust(s):
        pay(s["person"])
        v.locator(f'[data-actual="{s["id"]}"]').click()

    def training(sid,week=0):
        manager(week)
        tab(v,"training")
        v.locator(f'[data-session="{sid}"]').first.click()

    def attendance(sid,pid,mode,interval=None,week=0):
        training(sid,week)
        v.locator(f'[data-attend="{sid},{pid}"]').click()
        v.locator("#attMode").select_option(mode)
        if interval:
            v.locator("#attStart").fill(interval[0])
            v.locator("#attEnd").fill(interval[1])

    def audit(action,pid=None,outcome="completed",record=None,**dates):
        return audit_events(page,v,navigate,request,action,pid,outcome,"rowan.ellis",record,**dates)

    def settings(action):
        navigate(page,"/settings?week=0")
        act(v,action)

    decision("payrollWindow",start=0,length=4)
    case=sys.argv[2]
    if case in ("settings-first","date-first"):
        date_first=case=="date-first"
        def change(date_id,day,edit):
            date=v.locator("#"+date_id)
            if date_first:
                date.fill(iso(day))
            edit()
            if not date_first:
                date.fill(iso(day))

        # Untouched controls must inherit this destination's effective defaults.
        decision("shiftTimes",day=7,times={"Early":[450,870],"Late":[840,1275],"Night":[1230,480],"Long day":[450,1260]})
        decision("target",day=7,band="Early",counts={"Chef":2},female={"minimum":0,"roles":[]})
        settings("rules")
        def targets():
            v.get_by_role("spinbutton",name="Registered Nurse",exact=True).fill("1")
            v.locator("#femaleMinimum").fill("1")
            v.locator('[name="femaleRoles"][value="Registered nurse"]').check()
        change("targetDay",7,targets)
        expect(v.get_by_role("spinbutton",name="Registered Nurse",exact=True)).to_have_value("1")
        expect(v.locator("#femaleMinimum")).to_have_value("1")
        expect(v.locator('[name="femaleRoles"][value="Registered nurse"]')).to_be_checked()
        expect(v.get_by_role("spinbutton",name="Chef",exact=True)).to_have_value("2")
        act(v,"commitDecision")
        expect(v.get_by_text("Staffing targets saved",exact=True)).to_be_visible()
        v.locator("#targetDay").fill(iso(0))
        expect(v.locator("#femaleMinimum")).to_have_value("0")
        expect(v.get_by_role("spinbutton",name="Registered Nurse",exact=True)).to_have_value("0")
        day_view(7)
        for label in ["Female staff needed","Registered Nurse needed"]:
            expect(v.locator(".issue-card").filter(has_text=label).first).to_contain_text("0 of 1")
        pub=issue(1)
        assert sum(g["day"]==7 and g["band"]=="Early" and g["have"]==0 and g["need"]==1 for g in pub["gaps"])==2
        settings("shiftSettings")
        change("settingsDay",7,lambda:v.locator("#setEnd0").fill("14:45"))
        expect(v.locator("#setEnd1")).to_have_value("21:15")
        commit(v)
        for day,end in [(0,870),(7,885)]:
            manager(day//7)
            act(v,"add")
            v.locator("#quickPerson").select_option("MH014")
            v.locator("#quickDay").fill(iso(day))
            v.locator('[data-quick="Early"]').click()
            expect(v.locator("#drawer")).to_be_hidden()
            assert next(s for s in state()["shifts"] if s["person"]=="MH014" and s["day"]==day)["parts"]==[[450,end]]
        manager()
        tab(v,"staff")
        v.locator('[data-profile="MH013"]').click()
        v.locator('[data-contract="MH013"]').click()
        v.locator("#contractMode").select_option("pattern")
        change("contractWeek",7,lambda:v.locator("#patternHours").fill("30, 36"))
        commit(v)
        manager()
        tab(v,"staff")
        v.locator('[data-profile="MH013"]').click()
        v.locator('[data-contract="MH013"]').click()
        v.locator("#contractMode").select_option("pattern")
        v.locator("#contractWeek").fill(iso(14))
        expect(v.locator("#patternHours")).to_have_value("36, 30")
        for day in range(7,11):
            allocate("MH013",day,[[480,960]])
        settings("weekendSettings")
        change("premiumDay",11,lambda:v.locator("#premiumHours").fill("6"))
        commit(v)
        for day in [4,11]:
            allocate("MH007",day,[[450,1260]],"Long day")
        issue(1)
        expect(cell("MH014",7)).to_contain_text("07:30–14:45")
        earlier=issue()
        assert not any(g["day"]==0 and (g.get("check")=="female" or g["role"]=="Registered nurse") for g in earlier["gaps"])
        contract={0:{0:35},1:{0:30,4:32,3:2},2:{0:36}}
        weekend={0:{4:13.5,10:7},1:{4:13.5,10:6}}
        pdf("MH013",contract)
        pdf("MH007",weekend)
        sign()
        pdf("MH013",contract,"4/1")
        pdf("MH007",weekend,"4/1")
        for action,pid in [("target",None),("shiftTimes",None),("contract","MH013"),("fridayLong",None)]:
            audit(action,pid)
    elif case=="members":
        decision("target",day=0,band="Early",counts={"Registered nurse":1})
        allocate(rn,0,[[450,870]],"Early")
        sid=decision("session",day=0,title="Workshop",mode="timed",start=540,end=600,people=[rn,"MH002"])["session"]
        attendance(sid,rn,"absent");commit(v)
        attendance(sid,"MH002","full")
        v.locator("#override").fill("1.25")
        v.locator("#paidReason").fill("Authorised fictional payment")
        commit(v)
        before=state()["ledger"]["attendance"]
        first=issue()
        assert not any(g["day"]==0 for g in first["gaps"])
        training(sid)
        v.locator("[data-editsession]").click()
        v.locator('[name="trPeople"][value="MH003"]').check()
        commit(v)
        assert state()["ledger"]["attendance"]==before
        attendance(sid,"MH003","full");commit(v)
        final=issue()
        assert not any(g["day"]==0 for g in final["gaps"])
        day_view(0)
        expect(v.locator(".dayline").filter(has_text=names[rn])).to_contain_text("07:30–14:30")
        expect(cell(rn,0)).to_contain_text("07:30–14:30")
        slot=cell("MH002",0)
        assert slot.inner_text().count("Attended")==1 and "Booked" not in slot.inner_text()
        pdf(rn,{0:{1:7,4:7,5:0}})
        sign()
        pdf(rn,{0:{1:7,4:7,5:0}},"4/1")
        pdf("MH002",{0:{5:1.25}},"4/1")
        unlock()
        training(sid)
        v.locator("[data-editsession]").click()
        v.locator("#trDay").fill(iso(1))
        commit(v)
        assert all(a["review"] for a in state()["ledger"]["attendance"].values())
        audit("session","MH003",record=sid)
    elif case=="neighbour":
        allocate(rn,27,[[1380,960]],"Custom")
        sid=decision("session",day=28,title="Independent course",mode="direct",credit=540,context="separate",people=[rn])["session"]
        attendance(sid,rn,"full",week=4);commit(v)
        pay()
        expect(v.locator('[data-action="closePay"]')).to_be_disabled()
        assert "540 minutes attended, 480 minutes available" in decision("close",422,start=0,weeks=4)["error"]
        attendance(sid,rn,"absent",week=4);commit(v)
        sign()
        original=state()["ledger"]["closed"]
        pdf(rn,{3:{1:17,4:17,5:0}},"4/1")
        attendance(sid,rn,"full",week=4)
        expect(v.locator('[data-action="commitDecision"]')).to_be_disabled()
        expect(v.locator("#decisionError")).to_contain_text("27 Dec 2026")
        refused=decision("attendance",422,person=rn,session=sid,attendanceMode="full")
        assert "27/12/2026" in refused["error"]
        assert state()["ledger"]["attendance"][sid+"-"+rn]["attended"]==0
        for day in [27,28]:
            audit("attendance",rn,"blocked",sid,first=iso(day),last=iso(day))
        attendance(sid,rn,"partial",("17:00","19:00"),4);commit(v)
        issue(4)
        expect(cell(rn,28)).to_contain_text("17:00–19:00")
        decision("payrollWindow",start=4,length=4)
        pdf(rn,{0:{4:0,5:2}})
        sign()
        pdf(rn,{0:{4:0,5:2}},"8/1")
        pdf(rn,{3:{1:17,4:17,5:0}},"4/1")
        assert original in state()["ledger"]["periods"]
    elif case=="short":
        s=allocate(rn,0,[[450,455]])
        decision("target",day=0,band="Early",counts={"Registered nurse":1})
        for version,mode in enumerate(["planned","timed","zero"],1):
            if version>1:
                unlock()
            adjust(s)
            v.locator("#noWork").set_checked(mode=="zero")
            if mode=="timed":
                v.locator("#actStart").fill("07:30")
                v.locator("#actEnd").fill("07:35")
            v.locator("#adjustReason").fill("Fictional confirmation "+mode)
            commit(v)
            start=450 if mode=="zero" else 455
            result=issue()
            assert [(g["start"],g["end"]) for g in result["gaps"] if g["day"]==0]==[(start,870)]
            day_view(0)
            expect(v.locator(".issue-card").first).to_contain_text(("07:30" if mode=="zero" else "07:35")+"–14:30")
            expect(cell(rn,0)).to_contain_text("Unavailable" if mode=="zero" else "07:30–07:35")
            pdf(rn,{0:{1:0,4:0}})
            sign()
            pdf(rn,{0:{1:0,4:0}},"4/"+str(version))
        audit("actual",rn,record=s["id"])
    elif case=="midnight":
        decision("target",day=0,band="Night",counts={"Registered nurse":1})
        allocate(rn,0,[[1230,480]],"Night")
        manager();tab(v,"training");act(v,"bookTraining")
        v.locator("#trTitle").fill("Night workshop")
        v.locator("#trStart").fill("23:00")
        v.locator("#trEnd").fill("00:00")
        v.locator(f'[name="trPeople"][value="{rn}"]').check();commit(v)
        sid=state()["sessions"][-1]["id"]
        attendance(sid,rn,"full");commit(v)
        training(sid)
        v.locator("[data-editsession]").click()
        expect(v.locator("#trEnd")).to_have_value("00:00")
        commit(v)
        ds=decision("session",day=0,title="Independent midnight",mode="direct",credit=60,people=["MH002"])["session"]
        attendance(ds,"MH002","partial",("23:00","00:00"));commit(v)
        attendance(ds,"MH002","partial");expect(v.locator("#attEnd")).to_have_value("00:00");commit(v)
        zs=decision("session",day=1,title="Midnight start",mode="timed",start=0,end=60,people=["MH003"])["session"]
        attendance(zs,"MH003","full");commit(v)
        assert "valid duration" in decision("session",422,day=2,title="Zero",mode="timed",start=0,end=0,people=["MH003"])["error"]
        pub=issue()
        assert [(g["start"],g["end"]) for g in pub["gaps"] if g.get("shiftDay",g["day"])==0 and g["band"]=="Night"]==[(1380,1440)],pub["gaps"]
        expect(cell(rn,0)).to_contain_text("23:00–00:00")
        day_view(0)
        expect(v.locator(".issue-card").filter(has_text="23:00–00:00").first).to_be_visible()
        pdf(rn,{0:{1:11.5,4:10.5,5:1}})
        sign()
        pdf(rn,{0:{1:11.5,4:10.5,5:1}},"4/1")
        audit("attendance",rn,record=sid)
    elif case=="split":
        s=allocate(rn,6,[[1200,1320],[60,180]],"Split",secondDayOffset=1)
        old=issue()
        adjust(s)
        v.locator("#actualDay").select_option("7")
        v.locator("#actualSecondDay").select_option("1")
        v.locator("#adjustReason").fill("Confirmed later duties")
        commit(v)
        for day,clock in [(7,"20:00–22:00"),(8,"01:00–03:00")]:
            manager(1)
            v.locator(f'.personrow:has([data-edit="{s["id"]}"]) td').nth(day%7).locator('[data-edit]').click()
            lines=v.locator("#drawer .segment.at-work").all_text_contents()
            assert any("Mon 7 Dec 20:00–22:00" in line for line in lines),lines
            assert any("Tue 8 Dec 01:00–03:00" in line for line in lines),lines
        issue(1)
        for day,clock in [(7,"20:00–22:00"),(8,"01:00–03:00")]:
            expect(cell(rn,day)).to_contain_text(clock)
        pdf(rn,{0:{1:4,4:4},1:{1:0,4:0}})
        sign()
        pdf(rn,{0:{1:4,4:4},1:{1:0,4:0}},"4/1")
        assert old in state()["ledger"]["publications"]
        audit("actual",rn,record=s["id"])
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
