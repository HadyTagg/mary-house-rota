"""A refused payroll operation must be findable on the dates the manager attempted."""
from tab_controls import tab_control
import sys
from pathlib import Path
from playwright.sync_api import sync_playwright,expect
from findings import act,tab,commit,launch_browser,disposable_server
from review13 import with_accounts,iso
from review15 import audit_events
from handover_pdf import prepare_print,printed,assert_pdf_week

def workflow(page,v,signer,sv,reader,staff,navigate,request,decision):
    def open_payroll(host,view):
        navigate(host,"/manager?week=4")
        tab(view,"payroll")
    start,end=4,9
    person="MH001"
    decision("payrollWindow",start=start,length=5)
    request(page,"shift",dict(person=person,day=30,kind="Custom",parts=[[542,647]]))
    decision("publish",week=4,reason="Fictional five-week trial")
    for host,view in [(page,v),(signer,sv)]:
        open_payroll(host,view)
        act(view,"closePay")
    commit(sv)
    signed=request(page,"rota")
    act(v,"commitDecision")
    expect(v.locator("#decisionError")).to_contain_text("Another manager")
    decision("payrollWindow",422,start=6,length=4)
    assert request(page,"rota")==signed

    # The second manager opens the same signed version for correction.
    for host,view in [(page,v),(signer,sv)]:
        open_payroll(host,view)
        tab_control(view, "handoverChoice").select_option("9/1")
        act(view,"unlockPay")
        view.locator("#unlockReason").fill("Fictional private correction")
    commit(sv)
    opened=request(page,"rota")
    act(v,"commitDecision")
    expect(v.locator("#decisionError")).to_contain_text("Another manager")
    assert request(page,"rota")==opened
    # A re-sign cannot change the previous snapshot.
    decision("close",start=start,weeks=end,resignVersion=1)
    assert signed["ledger"]["closed"] in request(page,"rota")["ledger"]["periods"]
    navigate(reader,"/planner?week=4")
    expect(staff.locator(".personrow").filter(has_text="Orla Fenwick")).to_contain_text("09:02–10:47")
    open_payroll(page,v)
    v.locator("#payPerson").select_option(person)
    tab_control(v, "handoverChoice").select_option("9/1")
    prepare_print(v);act(v,"printPay");assert_pdf_week(printed(page,v),0,{4:1.75})
    for action,first,last in [("close",28,62),("unlock",28,62),("payrollWindow",42,69)]:
        def ids(day):
            rows=request(page,"audit",dict(action=action,outcome="blocked",first=iso(day),last=iso(day),export=True))["rows"]
            return {r["id"] for r in rows}
        ident={r["id"] for r in request(page,"audit",dict(action=action,outcome="blocked",export=True))["rows"]}
        assert len(ident)==1,(action,ident)
        for day in range(first,last+1):
            assert ids(day)==ident,(action,day)
        assert not ids(first-1) and not ids(last+1)
        csv=audit_events(page,v,navigate,request,action,None,"blocked","rowan.ellis",first=iso(last),last=iso(last))
        print(action,"audit explanation",csv[0]["explanation"],flush=True)
        assert {r["id"] for r in csv}==ident
        reason="Overlaps a signed handover" if action=="payrollWindow" else "Stale revision"
        assert {r["explanation"] for r in csv}=={reason}
        assert all("Fictional private correction" not in str(row) for row in csv)
    print("PASS period queries, matching detail/CSV, saved staff issue and signed 1.75-hour PDF",flush=True)

if __name__=="__main__":
    with sync_playwright() as p,launch_browser(p.chromium) as browser:
        if sys.argv[1]=="--postgres":
            with disposable_server() as (url,pw):
                with_accounts(browser,url,pw,workflow)
        else:with_accounts(browser,Path(sys.argv[1]).resolve().as_uri(),None,workflow)
