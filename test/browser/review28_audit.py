"""Rejected contract and agreement dates in manager audit searches and downloads."""
from tab_controls import tab_control
import json
import sys
from pathlib import Path
from playwright.sync_api import sync_playwright, expect
from findings import act, tab, commit, disposable_server, launch_browser
from review13 import with_accounts, iso
from review15 import audit_events
from handover_pdf import prepare_print, printed, assert_pdf_week


def workflow(page,v,signer,sv,reader,staff,navigate,request,decision):
    person="MH001"
    def state(): return request(page,"rota")
    def profile():
        navigate(page,"/manager?week=1")
        tab(v,"staff")
        v.locator(f'[data-profile="{person}"]').click()
        v.locator(f'[data-contract="{person}"]').click()
    decision("payrollWindow",start=0,length=4)
    agreement=dict(person=person,days=list(range(7)),kinds=["Early","Custom"],firm=False,start=None,end=None,
                   limit=None,maxShifts=None,notes="Private fictional note")
    decision("agreement",**{"from":35,"to":38},**agreement)
    ref=state()["ledger"]["agreements"][0]["id"]
    request(page,"shift",dict(person=person,day=8,kind="Custom",parts=[[480,705]]))
    decision("contract",person=person,week=1,once=True,pattern=[1800])
    decision("publish",week=1,reason="Fictional early duty")
    profile()
    v.locator("#patternHours").fill("32")
    navigate(signer,"/manager?week=1")
    tab(sv,"payroll")
    act(sv,"closePay")
    commit(sv)
    signed=state()
    act(v,"commitDecision")
    expect(v.locator("#decisionError")).to_be_visible()
    decision("contract",422,person=person,week=1,once=True,pattern=[1920])
    decision("agreement",422,id=ref,**{"from":8,"to":10},**agreement)
    assert state()==signed

    def matches(action,day):
        rows=request(page,"audit",dict(action=action,person=person,outcome="blocked",first=iso(day),last=iso(day),export=True))["rows"]
        return {r["id"] for r in rows}

    contract=[matches("contract",d) for d in range(6,15)]
    agreements=[matches("agreement",d) for d in [7,8,9,10,11,20,34,35,38,39]]
    print("Contract rejection counts by day",list(map(len,contract)),"agreement counts",list(map(len,agreements)),flush=True)
    assert not contract[0] and not contract[-1]
    assert len(contract[1])==2 and all(x==contract[1] for x in contract[1:-1])
    assert [bool(ids) for ids in agreements]==[False,True,True,True,False,False,False,True,True,False]
    assert len(set.union(*agreements))==1
    for action,day,ids in [("contract",13,contract[1]),("agreement",8,agreements[1]),("agreement",38,agreements[1])]:
        csv=audit_events(page,v,navigate,request,action,person,"blocked","rowan.ellis",first=iso(day),last=iso(day))
        assert {r["id"] for r in csv}==ids
        assert {r["explanation"] for r in csv}==({"Stale revision","Payroll locked"} if action=="contract" else {"Payroll locked"})
        assert all("Private fictional note" not in json.dumps(row) for row in csv)
        if action=="agreement": assert all(r["record"]==ref for r in csv)
    navigate(reader,"/planner?week=1")
    expect(staff.locator(".personrow").filter(has_text="Orla Fenwick").locator("td").nth(1)).to_contain_text("08:00–11:45")
    navigate(page,"/manager?week=1")
    tab(v,"payroll")
    v.locator("#payPerson").select_option(person)
    tab_control(v, "handoverChoice").select_option("4/1")
    prepare_print(v)
    act(v,"printPay")
    assert_pdf_week(printed(page,v),1,{0:30,4:3.75})
    print("PASS calendar dates, actor, lock and stale refusals, CSV, staff publication and signed PDF",flush=True)

if __name__=="__main__":
    with sync_playwright() as p,launch_browser(p.chromium) as browser:
        if sys.argv[1]=="--postgres":
            with disposable_server() as (url,password):
                with_accounts(browser,url,password,workflow)
        else:
            with_accounts(browser,Path(sys.argv[1]).resolve().as_uri(),None,workflow)
