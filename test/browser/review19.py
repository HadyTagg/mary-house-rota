"""MHR-102–105 on disposable PostgreSQL or a standalone preview. Pass --postgres or the preview path, then a case."""
import json
import sys
from pathlib import Path
from playwright.sync_api import expect, sync_playwright
from findings import act, tab, commit, launch_browser, disposable_server
from handover_pdf import prepare_print, printed, assert_pdf_week
from review13 import iso, with_accounts
from review15 import audit_events


def workflows(page,v,signer,b,reader,staff,navigate,request,decision):
    def state(): return request(page,"rota")
    people={p["id"]:p for p in state()["people"]}
    def manager(week=0,host=page,view=v):
        navigate(host,"/manager?week="+str(week))
        expect(view.locator(".personrow").first).to_be_visible()
    def payroll(pid=""):
        manager();tab(v,"payroll");v.locator("#payPerson").select_option(pid)
    def allocate(pid,day,start,end,kind="Custom"):
        return request(page,"shift",dict(person=pid,day=day,parts=[[start,end]],kind=kind))
    def issue(week):
        manager(week);act(v,"publish");v.locator("#pubReason").fill("Fictional staffing review");commit(v)
        navigate(reader,"/planner?week="+str(week))
        expect(staff.locator(".personrow").first).to_be_visible()
        return state()["ledger"]["publications"][-1]
    def profile(pid,**changes):
        p=people[pid]
        decision("profile",**dict(dict(person=pid,name=p["name"],role=p["role"],sex="Not recorded"),**changes))
    def course(pid,day,mode,**times):
        return decision("session",people=[pid],day=day,mode=mode,title="Fictional private workshop",**times)["session"]
    def attendance(pid,sid,day,mode):
        manager(day//7);tab(v,"training");v.locator(f'[data-session="{sid}"]').click()
        v.locator(f'[data-attend="{sid},{pid}"]').click();v.locator("#attMode").select_option(mode);commit(v)
    def absence(pid,shift,category):
        payroll(pid);v.locator(f'[data-actual="{shift["id"]}"]').click()
        v.locator("#category").select_option(category);v.locator("#adjustReason").fill("Fictional reconciliation");commit(v)
    def pdf():
        prepare_print(v);act(v,"printPay");return printed(page,v)
    def audit(action,pid,outcome,actor,record=None,**filters):
        return audit_events(page,v,navigate,request,action,pid,outcome,actor,record,**filters)
    nurse="Registered nurse"
    a,j="MH001","MH002"
    decision("payrollWindow",start=0,length=4)
    case=sys.argv[2]
    if case=="privacy":
        allocate(a,0,480,720)
        sid=course(j,0,"timed",start=540,end=600)
        attendance(j,sid,0,"full")
        decision("booking",person=j,category="Maternity leave",rows=[dict(day=0,leave=240)])
        profile("MH003",payRef="")
        payroll(a)
        for expanded in [False,True]:
            if expanded:v.locator("#pendingTraining summary").click()
            expect(v.locator("#content")).to_contain_text(people["MH003"]["name"])
            if expanded:expect(v.locator("#pendingTraining li")).to_contain_text(people[j]["name"])
            text=pdf();assert_pdf_week(text,0,{1:4,4:4})
            assert people[a]["name"] in text
            for forbidden in [people[j]["name"],j,people["MH003"]["name"],"MH003","Fictional private workshop",
                              "Reconcile training","Missing or duplicate payroll","Attended training overlaps"]:
                assert forbidden not in text,(forbidden,text)
        payroll();v.locator("#pendingTraining summary").click()
        text=pdf()
        for expected in [people[a]["name"],people[j]["name"],people["MH003"]["name"],"All staff total","Fictional private workshop"]:
            assert expected in text,expected
        events=audit("View print payroll",None,"completed","rowan.ellis")
        assert sorted((r["record"],tuple(json.loads(r["people"] or "[]"))) for r in events)==[("open",()),("open",(a,)),("open",(a,))]
    elif case=="reserved":
        for idx,pid in enumerate([a,j,"MH003"]):
            day=2
            sid=course(pid,day,"timed",start=720,end=780) if idx==2 else course(pid,day,"direct",credit=60)
            if idx==1:attendance(pid,sid,day,"full")
            morning=allocate(pid,day,0,720)
            afternoon=allocate(pid,day,780 if idx==2 else 720,0)
            absence(pid,morning,"Sick leave");absence(pid,afternoon,"Compassionate leave")
            if idx!=1:attendance(pid,sid,day,"full")
            if idx==2:continue
            payroll(pid);expect(v.locator('[data-action="closePay"]')).to_be_disabled()
            error=decision("close",422,start=0,weeks=4)["error"]
            for expected in [people[pid]["name"],"sickness","Compassionate leave","reserved date"]:assert expected in error,error
            v.locator("#pendingTraining summary").click()
            expect(v.locator("#pendingTraining")).to_contain_text("Wed 2 Dec")
            for ref in [morning["id"],afternoon["id"]]:expect(v.locator("#pendingTraining")).to_contain_text(ref)
            attendance(pid,sid,day,"absent")
        issue(0)
        for pid in [a,j,"MH003"]:
            cell=staff.locator(".personrow").filter(has_text=people[pid]["name"]).locator("td").nth(2)
            expect(cell).to_contain_text("Unavailable")
            if pid=="MH003":expect(cell).to_contain_text("Attended")
            else:expect(cell).not_to_contain_text("Attended")
        payroll();act(v,"closePay");commit(v)
        for pid in [a,j,"MH003"]:
            payroll(pid)
            text=pdf();assert "Signed v1" in text
            assert_pdf_week(text,0,{1:24,4:0,5:int(pid=="MH003"),7:11 if pid=="MH003" else 12,9:12})
        audit("attendance",a,"completed","rowan.ellis")
    elif case=="allocation":
        decision("target",day=0,band="Early",counts={nurse:2})
        for day in [0,7,14]:
            existing=allocate(a,day,450,870,"Early")
            second=existing if day!=14 else allocate("MH030",day+1,450,870)
            manager(day//7);act(v,"add");v.locator("#quickPerson").select_option(j)
            act(v,"quickDetails");v.locator("#kind").select_option("Early")
            expect(v.locator("#impact")).to_contain_text("minimum is met")
            manager(day//7,signer,b);b.locator(f'[data-edit="{second["id"]}"]').click();b.locator("#end0").fill("12:00")
            act(b,"save");expect(b.locator("#drawer")).to_be_hidden()
            if day!=14:
                before=state();act(v,"save");expect(v.locator("#error")).to_contain_text("Review the updated cover")
                for t in ["1 of 2","12:00–14:30"]:expect(v.locator("#impact")).to_contain_text(t)
                assert state()==before
                expect(v.locator("#who")).to_have_value(j)
            if day==0:
                page.once("dialog",lambda dialog:dialog.accept());act(v,"close");expect(v.locator("#drawer")).to_be_hidden()
                assert not any(s["person"]==j and s["day"]==day for s in state()["shifts"])
            else:
                v.locator("body").evaluate("""()=>{const t=window.MARY_SIM||window,f=t.fetch.bind(t);t.fetch=(r,i)=>{
                    if(String(r).endsWith('/api/shift')){window.sentShift=JSON.parse(i.body);t.fetch=f}return f(r,i)}}""")
                act(v,"save");expect(v.locator("#drawer")).to_be_hidden()
                before=state()
                payload=v.locator("body").evaluate("()=>window.sentShift")
                saved=request(page,"shift",payload)
                assert state()==before and len([s for s in before["shifts"] if s["person"]==j and s["day"]==day])==1
                assert len(audit("Add shift",j,"completed","rowan.ellis",saved["id"]))==1
            if day==7:
                for section in ["#drawer","#content"]:
                    manager(1)
                    if section=="#drawer":v.locator('thead [data-day="7"]').click()
                    else:tab(v,"checks")
                    card=v.locator(section+" .issue-card").filter(has_text="Mon 7 Dec").filter(has_text="Early")
                    for t in ["1 of 2","12:00–14:30"]:expect(card).to_contain_text(t)
            snap=issue(day//7)
            gaps=[g for g in snap["gaps"] if g["day"]==day and g["band"]=="Early" and g["role"]==nurse]
            if day==7:
                assert [(g["start"],g["end"],g["have"]) for g in gaps]==[(720,870,1)]
            if day==14:assert not gaps
            if day:expect(staff.locator(".personrow").filter(has_text=people[j]["name"]).locator("td").first).to_contain_text("07:30–14:30")
            assert len(audit("Edit shift",second["person"],"completed","fixture.signer",second["id"]))==1
            if day!=14:assert len(audit("Add shift",j,"blocked","rowan.ellis",first=iso(day),last=iso(day)))==1
    elif case=="roles":
        pid="MH013"
        allocate(pid,-7,450,870,"Early");older=issue(-1)
        old_view=request(reader,"planner?week=-1")
        allocate(pid,0,450,870,"Early")
        profile(pid,role=nurse,roleDay=3)
        decision("target",day=3,band="Early",counts={nurse:1})
        allocate(pid,3,450,870,"Early")
        decision("role",name="Fictional relief",archived=False)
        relief=next(r["id"] for r in state()["ledger"]["roleList"] if r["name"].lower()=="fictional relief")
        profile(pid,role=relief,roleDay=5);allocate(pid,5,540,720)
        snap=issue(0)
        assert not any(g["day"]==3 and g["role"]==nurse for g in snap["gaps"])
        manager();v.locator('thead [data-day="3"]').click()
        expect(v.locator(".dayline").filter(has_text=people[pid]["name"])).to_contain_text("Registered Nurse")
        manager()
        for view,roles in [(v,["Support worker",nurse,relief]),(staff,["Support Worker","Registered Nurse","Fictional Relief"])]:
            for r,i in zip(roles,[0,3,5]):
                view.locator("#role").select_option(r)
                row=view.locator(".personrow").filter(has_text=people[pid]["name"])
                expect(row).to_have_count(1)
                expect(row.locator("td").nth(i)).to_contain_text("09:00–12:00" if i==5 else "07:30–14:30")
                expect(row.locator(".chip")).to_have_count(1)
            view.locator("#role").select_option("")
            rows=view.locator(".personrow").filter(has_text=people[pid]["name"])
            expect(rows.locator(".chip")).to_have_count(3)
        assert older in state()["ledger"]["publications"] and request(reader,"planner?week=-1")==old_view
    else: raise ValueError(case)
    print("PASS "+case,flush=True)


if __name__=="__main__":
    with sync_playwright() as p, launch_browser(p.chromium) as browser:
        if sys.argv[1]=="--postgres":
            with disposable_server() as (url,password):with_accounts(browser,url,password,workflows)
        else:with_accounts(browser,Path(sys.argv[1]).resolve().as_uri(),None,workflows)
