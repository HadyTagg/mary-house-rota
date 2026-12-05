"""Run with --postgres or a preview path, then role-change, signature, capacity or pickers."""
from tab_controls import tab_control
import sys
from pathlib import Path
from playwright.sync_api import expect, sync_playwright
from findings import act, tab, commit, launch_browser, disposable_server
from handover_pdf import prepare_print, printed, assert_pdf_week
from review13 import iso, with_accounts
from review15 import audit_events


def workflows(page,v,signer,b,reader,staff,navigate,request,decision):
    def state(): return request(page,"rota")
    people={p["id"]:p["name"] for p in state()["people"]}
    def manager(week=0,host=page,view=v):
        navigate(host,"/manager?week="+str(week))
        expect(view.locator(".personrow").first).to_be_visible()
    def change_role(pid,day,role):
        manager(day//7,signer,b);tab(b,"staff");b.locator(f'[data-profile="{pid}"]').click()
        b.locator("#roleDay").fill(iso(day));b.locator("#staffRole").select_option(role);commit(b)
    def issue(week):
        manager(week);act(v,"publish");v.locator("#pubReason").fill("Fictional staffing review");commit(v)
        navigate(reader,"/planner?week="+str(week))
        expect(staff.locator(".personrow").first).to_be_visible()
        return state()["ledger"]["publications"][-1]
    def allocate(pid,day,start,end):
        return request(page,"shift",dict(person=pid,day=day,kind="Custom",parts=[[start,end]]))
    def payroll(pid="MH001"):
        manager();tab(v,"payroll");v.locator("#payPerson").select_option(pid)
    def award_absence(pid,shift,category):
        payroll(pid);v.locator(f'[data-actual="{shift["id"]}"]').click()
        v.locator("#category").select_option(category);v.locator("#adjustReason").fill("Fictional test");commit(v)
    def assert_print(expected):
        prepare_print(v);act(v,"printPay");assert_pdf_week(printed(page,v),0,expected)
    def audit(action,pid,outcome,actor,record=None,**filters):
        return audit_events(page,v,navigate,request,action,pid,outcome,actor,record,**filters)
    nurse="Registered nurse"
    support="Support worker"
    decision("payrollWindow",start=0,length=4)
    case=sys.argv[2]
    if case=="role-change":
        decision("target",day=0,band="Early",counts={nurse:1,support:1})
        for day,pid in [(0,"MH001"),(7,"MH002")]:
            manager(day//7);act(v,"add");v.locator("#quickPerson").select_option(pid)
            act(v,"quickDetails");v.locator("#kind").select_option("Early")
            expect(v.locator("#impact")).to_contain_text("Registered Nurse minimum is met")
            change_role(pid,day,support)
            before=state();act(v,"save")
            expect(v.locator("#error")).to_contain_text("Review the updated cover")
            for text in ["from Registered Nurse to Support Worker","0 of 1","07:30–14:30"]:
                expect(v.locator("#impact")).to_contain_text(text)
            expect(v.locator("#who option:checked")).to_contain_text("Support Worker")
            assert state()==before
            if day==0:
                page.once("dialog",lambda dialog:dialog.accept());act(v,"close")
                expect(v.locator("#drawer")).to_be_hidden()
                assert not state()["shifts"]
            else:
                v.locator("body").evaluate("""()=>{const t=window.MARY_SIM||window,f=t.fetch.bind(t);t.fetch=(r,i)=>{
                    if(String(r).endsWith('/api/shift')){window.sentShift=JSON.parse(i.body);t.fetch=f}return f(r,i)}}""")
                act(v,"save");expect(v.locator("#drawer")).to_be_hidden()
                duty=state()["shifts"][0];assert state()["ledger"]["shiftRoles"][duty["id"]]==support
                payload=v.locator("body").evaluate("()=>window.sentShift")
                saved=state();assert request(page,"shift",payload)["id"]==duty["id"] and state()==saved
                for area in ["#drawer","#content"]:
                    manager(1)
                    if area=="#drawer":v.locator("thead [data-day='7']").click()
                    else:tab(v,"checks")
                    card=v.locator(area+" .issue-card").filter(has_text="Mon 7 Dec").filter(has_text="Registered Nurse")
                    expect(card).to_contain_text("0 of 1");expect(card).to_contain_text("07:30–14:30")
                snap=issue(1)
                assert [(g["have"],g["need"]) for g in snap["gaps"] if g["day"]==7 and g["role"]==nurse]==[(0,1)]
                staff.locator("#role").select_option("Support Worker")
                expect(staff.locator(".personrow").filter(has_text=people[pid])).to_contain_text("07:30–14:30")
                assert len(audit("Add shift",pid,"completed","rowan.ellis",duty["id"]))==1
            assert len(audit("Add shift",pid,"blocked","rowan.ellis",first=iso(day),last=iso(day)))==1
            audit("profile",pid,"completed","fixture.signer")
        # A quick choice also names the proposed role. A change opens a full review before adding it.
        manager(2);act(v,"add");v.locator("#quickPerson").select_option("MH003")
        change_role("MH003",14,support)
        v.locator('[data-quick="Early"]').click()
        expect(v.locator("#impact")).to_contain_text("from Registered Nurse to Support Worker")
        expect(v.locator("#impact")).to_contain_text("0 of 1")
        assert not any(s["person"]=="MH003" for s in state()["shifts"])
    elif case=="pickers":
        pid="MH013";prior=allocate(pid,4,600,660)
        change_role(pid,3,nurse)
        decision("role",name="Relief coordinator",archived=False)
        role_id=next(r["id"] for r in state()["ledger"]["roleList"] if r["name"].lower()=="relief coordinator")
        change_role(pid,5,role_id)
        manager();v.locator("#role").select_option(nurse);v.locator(f'[data-new="{pid},3"]').click()
        def picker(control,person,role):
            v.locator("#"+control).click()
            dialog=v.locator("dialog.staff-picker");dialog.locator("input").fill(person)
            result=dialog.locator(".staff-picker-results button");expect(result).to_have_count(1)
            expect(result).to_contain_text(people[person]+" · "+role)
            result.click()
            expect(v.locator("#"+control+" option:checked")).to_contain_text(people[person]+" · "+role)
        for date_field,control in [("quickDay","quickPerson"),("when","who")]:
            for day,label in [(2,"Support Worker"),(3,"Registered Nurse"),(2,"Support Worker"),(0,"Support Worker"),(5,"Relief Coordinator"),(0,"Support Worker"),(3,"Registered Nurse")]:
                v.locator("#"+date_field).fill(iso(day))
                picker(control,pid,label)
            picker(control,"MH007","Senior Support Worker");picker(control,pid,"Registered Nurse")
            if control=="quickPerson":act(v,"quickDetails")
        v.locator("#kind").select_option("Early");act(v,"save");expect(v.locator("#drawer")).to_be_hidden()
        manager();v.locator("[data-day='3']").first.click()
        expect(v.locator(".dayline").filter(has_text=people[pid])).to_contain_text("Registered Nurse")
        manager();v.locator("#role").select_option(support);v.locator(f'[data-edit="{prior["id"]}"]').click()
        picker("who",pid,"Support Worker")
        assert state()["ledger"]["shiftRoles"][prior["id"]]==support
        issue(0);staff.locator("#role").select_option("Registered Nurse")
        expect(staff.locator(".personrow").filter(has_text=people[pid])).to_contain_text("07:30–14:30")
    elif case=="capacity":
        for index,pid in enumerate(["MH001","MH002"]):
            def attend(mode):
                manager();tab(v,"training");v.locator(f'[data-session="{sid}"]').click()
                v.locator(f'[data-attend="{sid},{pid}"]').click()
                v.locator("#attMode").select_option(mode)
                if mode=="partial":
                    v.locator("#attStart").fill("12:00");v.locator("#attEnd").fill("13:00")
                commit(v)
            def course():
                return decision("session",people=[pid],day=2,mode="direct",credit=120,title="Fictional workshop")["session"]
            if index:
                sid=course();attend("full")
            first=allocate(pid,2,0,720);second=allocate(pid,2,780,0)
            award_absence(pid,first,"Sick leave");award_absence(pid,second,"Compassionate leave")
            if not index:
                sid=course();attend("full")
            payroll(pid);expect(v.locator('[data-action="closePay"]')).to_be_disabled()
            v.locator("#pendingTraining summary").click()
            for text in [people[pid],"Wed 2 Dec","120 minutes attended","60 minutes available"]:
                expect(v.locator("#pendingTraining")).to_contain_text(text)
            before=state();assert "60 minutes available" in decision("close",422,start=0,weeks=4)["error"] and state()==before
            manager();tab(v,"training");v.locator(f'[data-session="{sid}"]').click()
            expect(v.locator("#drawer .impact").filter(has_text=people[pid])).to_contain_text("60 minutes available")
            attend("partial")
            payroll(pid);assert_print({1:24,5:1,7:11,9:12})
        issue(0)
        for pid in ["MH001","MH002"]:
            cell=staff.locator(".personrow").filter(has_text=people[pid]).locator("td").nth(2)
            for t in ["Unavailable","Attended","12:00–13:00"]:expect(cell).to_contain_text(t)
        payroll();act(v,"closePay");commit(v)
        for pid in ["MH001","MH002"]:
            payroll(pid);expect(v.locator(".period-dates")).to_contain_text("Signed v1")
            assert_print({1:24,5:1,7:11,9:12})
            audit("attendance",pid,"completed","rowan.ellis")
    elif case=="signature":
        duty=allocate("MH001",0,480,720)
        payroll();act(v,"closePay");commit(v)
        expect(v.locator("#handoverChoice")).to_have_value("4/1");assert_print({1:4,4:4})
        act(v,"unlockPay");v.locator("#unlockReason").fill("Fictional adjustment");commit(v)
        v.locator(f'[data-actual="{duty["id"]}"]').click();v.locator("#actStart").fill("08:00");v.locator("#actEnd").fill("13:00")
        v.locator("#adjustReason").fill("Confirmed fictional finish");commit(v)
        def intercept(mode):
            v.locator("body").evaluate("""(body,mode)=>{
              const target=window.MARY_SIM||window,send=target.fetch.bind(target);
              target.fetch=async(url,init)=>{
                if(String(url).endsWith('/api/decision') && JSON.parse(init.body).type==='close'){
                  target.fetch=send;const reply=await send(url,init);window.sentClose=JSON.parse(init.body);
                  if(mode==='lose')throw Error('Fictional lost reply');
                  await new Promise(done=>{window.releaseClose=done;body.dataset.held='yes'});
                  return reply;
                }return send(url,init);
              };
            }""",mode)
        act(v,"closePay");intercept("hold");act(v,"commitDecision")
        expect(v.locator("body")).to_have_attribute("data-held","yes")
        request(signer,"decision",dict(type="payrollWindow",rev=state()["ledger"]["rev"],start=4,length=4))
        manager(4,signer,b);tab(b,"payroll");act(b,"closePay");commit(b)
        expect(b.locator("#handoverChoice")).to_have_value("8/1")
        v.locator("body").evaluate("()=>window.releaseClose()")
        expect(v.locator("#drawer")).to_be_hidden()
        expect(v.locator("#handoverChoice")).to_have_value("4/2")
        page.reload()
        expect(v.locator("#handoverChoice")).to_have_value("4/2")
        expect(v.locator("#payPerson")).to_have_value("MH001");assert_print({1:5,4:5})
        tab_control(v, "handoverChoice").select_option("4/1");assert_print({1:4,4:4})
        audit_rows=audit("View print payroll","MH001","completed","rowan.ellis")
        assert sorted(r["record"] for r in audit_rows)==["4/1","4/1","4/2"]
        for start,recover in [(8,"retry"),(12,"reload")]:
            decision("payrollWindow",start=start,length=4);payroll();act(v,"closePay");intercept("lose");act(v,"commitDecision")
            expect(v.locator("#decisionError")).to_contain_text("response was lost")
            payload=v.locator("body").evaluate("()=>window.sentClose")
            before=state()
            if recover=="retry":commit(v)
            else:
                page.reload();expect(v.locator("#drawer")).to_contain_text("previous save completed");act(v,"close")
            expect(v.locator("#handoverChoice")).to_have_value(str(start+4)+"/1")
            assert state()==before
            receipt=request(page,"decision",payload)
            assert (receipt["start"],receipt["weeks"],receipt["version"])==(start,start+4,1)
            assert request(page,"decision-status",dict(operation=payload["operation"]))["receipt"]==receipt
            audit("close",None,"completed","rowan.ellis",first=iso(start*7),last=iso(start*7+27))
    else:raise ValueError(case)
    print("PASS "+case,flush=True)


if __name__=="__main__":
    with sync_playwright() as p, launch_browser(p.chromium) as browser:
        if sys.argv[1]=="--postgres":
            with disposable_server() as (url,password):with_accounts(browser,url,password,workflows)
        else:with_accounts(browser,Path(sys.argv[1]).resolve().as_uri(),None,workflows)
