"""MHR-098 through MHR-101. Run with a standalone preview path or --postgres."""
from tab_controls import match_staff, tab_control
import json
from handover_pdf import prepare_print, printed, assert_pdf_week
import sys
from pathlib import Path
from playwright.sync_api import expect, sync_playwright
from findings import act, tab, commit, launch_browser, disposable_server
from review13 import iso, with_accounts
from review15 import audit_events


def workflows(page, v, signer, other, reader, staff, navigate, request, decision):
    state = lambda: request(page, "rota")
    names = {p["id"]: p["name"] for p in state()["people"]}

    def manager(week=0):
        navigate(page, "/manager?week="+str(week))
        expect(v.locator(".personrow")).to_have_count(50)

    def payroll(pid="", version=None):
        manager()
        tab(v, "payroll")
        if version:
            tab_control(v, "handoverChoice").select_option(version)
        v.locator("#payPerson").select_option(pid)

    def publish(week):
        manager(week)
        act(v, "publish")
        v.locator("#pubReason").fill("Fictional acceptance check")
        commit(v)

    def cell(pid, day):
        navigate(reader, "/planner?week="+str(day//7))
        return staff.locator(".personrow").filter(has_text=names[pid]).locator("td").nth(day%7)

    def select_session(sid, day):
        manager(day//7)
        tab(v, "training")
        v.locator(f'[data-session="{sid}"]').click()

    def attend(sid, pid, day, mode, date_choice=None, paid=False):
        select_session(sid, day)
        v.locator(f'[data-attend="{sid},{pid}"]').click()
        if date_choice:
            v.locator("#attDate").select_option(date_choice)
        v.locator("#attMode").select_option(mode)
        if paid:
            v.locator("#override").fill("1")
            v.locator("#paidReason").fill("Fictional authorised payment")
        commit(v)

    def allocate(pid, day, start, end, kind="Custom"):
        return request(page, "shift", dict(person=pid, day=day, parts=[[start,end]], kind=kind))

    def adjust(pid, shift, category=None):
        payroll(pid)
        v.locator(f'[data-actual="{shift["id"]}"]').click()
        if category:
            v.locator("#category").select_option(category)
        else:
            v.locator("#actStart").fill("11:00")
            v.locator("#actEnd").fill("15:00")
            v.locator("#actualDay").select_option("28")
        v.locator("#adjustReason").fill("Fictional attendance reconciliation")
        commit(v)

    def report(pid, version, week_index, expected):
        payroll(pid,version)
        row=v.locator(".payScroll tbody tr").nth(week_index)
        values=[float(x) for x in row.locator("td").all_text_contents()]
        assert all(values[index]==value for index,value in expected.items()),(pid,values,expected)
        prepare_print(v)
        act(v,"printPay")
        text=printed(page,v)
        assert names[pid] in text
        assert_pdf_week(text,week_index,expected)

    decision("payrollWindow",start=0,length=4)
    if sys.argv[2]=="print":
        ids={name:pid for pid,name in names.items()}
        a,b=ids["Orla Fenwick"],ids["Jamie Calder"]
        shift=allocate(a,0,480,720)
        allocate(b,0,480,540)
        payroll(a);act(v,"closePay");commit(v)
        act(v,"unlockPay");v.locator("#unlockReason").fill("Fictional correction");commit(v)
        decision("actual",id=shift["id"],category="Care worked",actualDay=0,start=480,end=780,minutes=300,reason="Fictional extension")
        payroll(a);act(v,"closePay");commit(v)
        allocate(a,28,480,660)
        decision("payrollWindow",start=4,length=4)
        payroll();act(v,"closePay");commit(v)
        for pid,version,new_pid,new_version,care in [(a,"4/1",b,"4/1",4),(a,"4/2","","4/1",5),
                                                     ("","4/1",a,"4/2",None),(a,"8/1",b,"4/2",3)]:
            payroll(pid,version)
            prepare_print(v)
            v.locator("body").evaluate("""body=>{
              const target=window.MARY_SIM || window;
              const send=target.fetch.bind(target);
              target.fetch=async(url,init)=>{
                if(String(url).endsWith('/api/view') && JSON.parse(init.body).view==='print payroll'){
                  target.fetch=send;const reply=await send(url,init);
                  await new Promise(done=>{window.finishAudit=done;body.dataset.held='yes'});return reply;
                }return send(url,init);
              };
            }""")
            act(v,"printPay")
            expect(v.locator("body")).to_have_attribute("data-held","yes")
            v.locator("#payPerson").select_option(new_pid)
            tab_control(v, "handoverChoice").select_option(new_version)
            v.locator("body").evaluate("()=>window.finishAudit()")
            text=printed(page,v)
            assert "Signed v"+version[-1] in text
            if pid:
                assert names[a] in text and names[b] not in text
                assert_pdf_week(text,0,{1:care,4:care})
            else:
                assert all(name in text for name in names.values()) and "All staff total" in text
        payroll(b,"4/2")
        prepare_print(v)
        v.locator("body").evaluate("""()=>{
          const target=window.MARY_SIM || window,send=target.fetch.bind(target);
          target.fetch=async(url,init)=>{
            if(String(url).endsWith('/api/view') && JSON.parse(init.body).view==='print payroll'){
              target.fetch=send;throw Error('Fictional audit failure');
            }return send(url,init);
          };
        }""")
        act(v,"printPay")
        expect(v.locator("#toast")).to_contain_text("Fictional audit failure")
        assert v.locator("body").evaluate("()=>window.printHTML===null")
        assert not request(page,"audit",dict(action="View print payroll",person=b))["rows"]
        act(v,"printPay");text=printed(page,v);assert names[b] in text and names[a] not in text
        assert_pdf_week(text,0,{1:1,4:1})
        rows=audit_events(page,v,navigate,request,"View print payroll",None,"completed","rowan.ellis")
        assert len(rows)==5
        assert sorted((r["record"],json.loads(r["people"] or "[]")[0] if json.loads(r["people"] or "[]") else "") for r in rows)==sorted([("4/1",a),("4/2",a),("4/1",""),("8/1",a),("4/2",b)])
        assert all((r["first"],r["last"]) == (("28","55") if r["record"]=="8/1" else ("0","27")) for r in rows)
        print("PASS MHR-099 delayed print, individual, all staff, v1/v2, failure, retry, five PDFs and five matching audit/CSV events over two periods",flush=True)
        return

    if sys.argv[2]=="direct":
        checks=[]
        for i,category in enumerate(["Compassionate leave","Maternity leave"]):
            for weekly in (False,True):
                for first in (False,True):
                    pid=f"MH0{20+4*i+2*weekly+first}"
                    sid=decision("session",day=2,title="Fictional "+pid,mode="direct",credit=60,people=[pid])["session"]
                    if first:attend(sid,pid,2,"full")
                    manager();tab(v,"leave");act(v,"teamLeave")
                    v.locator("#chooseLeaveStaff").select_option(pid)
                    v.locator("#leaveType").select_option(category)
                    if weekly:v.locator("#weekHours").fill("35")
                    else:
                        v.locator("#leaveDateMode").select_option("dates")
                        v.locator("#leaveFrom").fill(iso(2));v.locator("#leaveTo").fill(iso(2))
                        v.locator("#lh0").fill("4")
                    commit(v)
                    if not first:attend(sid,pid,2,"full")
                    select_session(sid,2)
                    warning=v.locator("#drawer .impact").filter(has_text=category)
                    for t in [names[pid],"Wed 2 Dec","reserved date"]:expect(warning).to_contain_text(t)
                    payroll(pid);expect(v.locator('[data-action="closePay"]')).to_be_disabled()
                    assert category in decision("close",422,start=0,weeks=4)["error"]
                    attend(sid,pid,2,"absent")
                    amount=35 if weekly else 4
                    checks.append((pid,{1:amount,4:0,5:0,7+i:amount}))
        for day,pid,paid in [(8,"MH031",False),(2,"MH032",True)]:
            sid=decision("session",day=day,title="Control "+pid,mode="direct",credit=60,people=[pid])["session"]
            if paid:decision("booking",person=pid,category="Compassionate leave",rows=[dict(day=day,leave=240)])
            attend(sid,pid,day,"absent" if paid else "full",paid=paid)
        publish(0)
        for pid,values in checks:
            slot=cell(pid,2)
            expect(slot).to_contain_text("Unavailable")
            expect(slot).not_to_contain_text("Attended")
            expect(slot).not_to_contain_text("leave")
        payroll();act(v,"closePay");commit(v)
        for pid,values in checks:report(pid,"4/1",0,values)
        report("MH031","4/1",1,{1:1,5:1})
        report("MH032","4/1",0,{1:5,5:1,7:4})
        audit_events(page,v,navigate,request,"attendance","MH020","completed","rowan.ellis")
        print("PASS MHR-098 eight conflicts and reconciliations, free date, paid-absence control, signed PDFs, staff issues and audit CSV",flush=True)
        return

    one,two="MH030","MH031"
    c=dict(day=0,mode="timed",title="Fictional moved workshop",start=540,end=600,people=[one,two])
    sid=decision("session",**c)["session"]
    for pid in (one,two):attend(sid,pid,0,"full")
    select_session(sid,0);v.locator("[data-editsession]").click()
    v.locator("#trDay").fill(iso(28));v.locator("#trStart").fill("10:00");v.locator("#trEnd").fill("11:00");commit(v)
    attend(sid,one,28,"full","original");attend(sid,two,28,"full","new")
    categories=["Compassionate leave","Maternity leave"]
    for index,category in enumerate(categories):
        pid=f"MH00{index+1}"
        shift=allocate(pid,27,1230,0,"Night")
        adjust(pid,shift);adjust(pid,shift,category)
    control=allocate("MH003",2,660,900);adjust("MH003",control,"Compassionate leave")
    publish(3);publish(4);publish(0)
    for pid in ["MH001","MH002"]:
        slot=cell(pid,27)
        expect(slot).to_contain_text("Unavailable")
        slot.locator(".published-card summary").click()
        expect(slot.locator(".card-breakdown")).to_contain_text("Mon 28 Dec")
        expect(slot.locator(".card-breakdown")).to_contain_text("11:00–15:00")
        expect(cell(pid,28)).to_have_text("–")
    for pid,day,times in [(one,0,"09:00–10:00"),(two,28,"10:00–11:00")]:
        slot=cell(pid,day);expect(slot).to_contain_text("Attended");expect(slot).to_contain_text(times)
    for start in (0,4):
        if start:decision("payrollWindow",start=start,length=4)
        payroll();act(v,"closePay");commit(v)
        version=f"{start+4}/1"
        for i,category in enumerate(categories):
            pid=f"MH00{i+1}"
            report(pid,version,0 if start else 3,{1:0 if start else 3.5,7+i:0 if start else 3.5})
            manager(start if start else 3);tab(v,"leave")
            match_staff(v, "leaveStaff", names[pid])
            for scope in ("week","period","all"):
                tab_control(v, "leaveScope").select_option(scope)
                hours="3.5 h" if start or scope=="all" else "0 h"
                expect(v.locator(".leave-total > strong")).to_have_text(hours)
                expect(v.locator(".leave-breakdown > div").filter(has_text=category)).to_contain_text(hours)
                expect(v.locator(".listitem")).to_have_count(int(hours!="0 h"))
                if hours!="0 h":expect(v.locator(".listitem")).to_contain_text("Mon 28 Dec")
        for pid in (one,two):
            report(pid,version,0,{1:int((pid==two)==bool(start)),5:int((pid==two)==bool(start))})
            manager(start);tab(v,"training")
            for query in [names[pid],pid.lower()]:
                match_staff(v, "trainingStaff", query)
                for scope in ("week","period","all"):
                    tab_control(v, "trainingScope").select_option(scope)
                    rows=v.locator(".listitem")
                    visible=(pid==one or bool(start) or scope=="all")
                    expect(rows).to_have_count(int(visible))
                    if visible:
                        expect(rows).to_contain_text("Scheduled Mon 28 Dec")
                        relevant=scope=="all" or bool(start)==(pid==two)
                        expect(rows.filter(has_text=names[pid]+" · Attended")).to_have_count(int(relevant))
                        if relevant:expect(rows).to_contain_text("Mon 30 Nov · 09:00–10:00" if pid==one else "Mon 28 Dec · 10:00–11:00")
                        expect(rows).not_to_contain_text(names[two if pid==one else one]+" · Attended")
    manager();tab(v,"leave");match_staff(v, "leaveStaff", "MH003")
    expect(v.locator(".listitem")).to_contain_text("Wed 2 Dec · 4 h")
    audit_events(page,v,navigate,request,"actual","MH001","completed","rowan.ellis")
    audit_events(page,v,navigate,request,"attendance",one,"completed","rowan.ellis",sid)
    print("PASS MHR-100/101 corrected Monday and same-date leave, original and next signed PDFs, retained and rescheduled attendance, name and ID across three scopes, reloaded staff issues, audit detail/CSV",flush=True)


if __name__=="__main__":
    with sync_playwright() as p, launch_browser(p.chromium) as browser:
        if sys.argv[1]=="--postgres":
            with disposable_server() as (url,password):with_accounts(browser,url,password,workflows)
        else:with_accounts(browser,Path(sys.argv[1]).resolve().as_uri(),None,workflows)
