"""MHR-149. Link staffing gaps to the weekly cell where a manager can see them."""
from tab_controls import tab_control
import sys
from pathlib import Path
from playwright.sync_api import expect, sync_playwright
from findings import expect_duty_row, act, tab, commit, disposable_server, launch_browser
from review13 import with_accounts, iso
from review15 import audit_events
from handover_pdf import prepare_print, printed, assert_pdf_week


def workflow(page,v,other,ov,reader,staff,navigate,request,decision):
    rn="MH001"
    def mgr():
        navigate(page,"/manager?week=0")
        expect(v.locator(".personrow").first).to_be_visible()
    def row():
        return v.locator(".personrow").filter(has_text="Orla Fenwick")
    def pay():
        mgr()
        tab(v,"payroll")
        v.locator("#payPerson").select_option(rn)
    def issue():
        mgr()
        act(v,"publish")
        v.locator("#pubReason").fill("Fictional staffing comparison")
        commit(v)
        return request(page,"rota")["ledger"]["publications"][-1]
    decision("payrollWindow",start=0,length=4)
    if len(sys.argv)>2 and sys.argv[2]=="split":
        # The first of two Split duties is short twice. The Tuesday duty is fully covered.
        decision("target",day=0,band="Early",counts={"Registered nurse":1})
        decision("target",day=1,band="Early",counts={"Registered nurse":0})
        duty=request(page,"shift",dict(person=rn,day=0,parts=[[450,720],[120,240]],kind="Split"))
        sid=decision("session",title="Fictional RN workshop",day=0,mode="timed",start=540,end=555,people=[rn])["session"]
        decision("attendance",session=sid,person=rn,attendanceMode="full")
        pub=issue()
        assert [(g["day"],g["start"],g["end"]) for g in pub["gaps"]]==[(0,540,555),(0,720,870)]
        mgr()
        monday=row().locator("td").nth(0)
        tuesday=row().locator("td").nth(1)
        monday.locator(".shift-card summary").click()
        flags=monday.locator(".detail-section").filter(has_text="Needs attention").locator("span").all_text_contents()
        later=tuesday.locator("[data-warning]").all_text_contents()
        print("Split Monday flags:",flags,"Tuesday flags:",later,flush=True)
        assert len(flags)==2 and "09:00–09:15" in flags[0] and "12:00–14:30" in flags[1]
        assert not later
        navigate(reader,"/planner?week=0")
        cells=staff.locator(".personrow").filter(has_text="Orla Fenwick").locator("td")
        expect_duty_row(cells.nth(0),"Mon 30 Nov","On duty","07:30–09:00")
        expect_duty_row(cells.nth(0),"Mon 30 Nov","On duty","09:15–12:00")
        expect_duty_row(cells.nth(0),"Tue 1 Dec","On duty","02:00–04:00")
        expect(cells.nth(1).locator(".chip")).to_have_count(0)
        pay()
        act(v,"closePay")
        commit(v)
        prepare_print(v)
        act(v,"printPay")
        assert_pdf_week(printed(page,v),0,{4:6.25,5:0.25})
        audit_events(page,v,navigate,request,"attendance",rn,"completed","rowan.ellis",sid,first=iso(0),last=iso(0))
        print("PASS MHR-149 two distinct gaps on Monday, no Tuesday warning, both published duties, signed 6.25 care + 0.25 training, audit/CSV",flush=True)
        return
    decision("target",day=0,band="Daily",counts={"Registered nurse":1})
    decision("target",day=2,band="Daily",counts={"Registered nurse":0})
    duty=request(page,"shift",dict(person=rn,day=0,parts=[[1230,480]],kind="Night"))
    first=issue()
    pay()
    v.locator(f'[data-actual="{duty["id"]}"]').click()
    v.locator("#category").select_option("Care worked")
    v.locator("#actStart").fill("11:00")
    v.locator("#actEnd").fill("15:00")
    v.locator("#actualDay").select_option("1")
    v.locator("#adjustReason").fill("Confirmed Tuesday RN attendance")
    commit(v)
    pub=issue()
    assert [(g["day"],g["have"],g["need"]) for g in pub["gaps"]]==[(0,0,1)]
    assert first in request(page,"rota")["ledger"]["publications"]
    navigate(reader,"/planner?week=0")
    cells=staff.locator(".personrow").filter(has_text="Orla Fenwick").locator("td")
    expect(cells.nth(0)).not_to_contain_text("20:30")
    expect_duty_row(cells.nth(0),"Tue 1 Dec","On duty","11:00–15:00")
    expect(cells.nth(1).locator(".chip")).to_have_count(0)
    for day,count in [(0,"0 of 1"),(1,"1 of 1")]:
        mgr()
        v.locator(f'thead [data-day="{day}"]').click()
        expect(v.locator("#drawer")).to_contain_text(count)
    mgr()
    monday=v.locator('.gaprow').filter(has_text="Open cover").locator('td').nth(0).locator('button[data-day]')
    tuesday=row().locator("td").nth(1)
    print("Monday open-cover buttons:",monday.count(),"Tuesday labels:",tuesday.locator("[data-warning]").all_text_contents(),flush=True)
    assert monday.count()==1 and tuesday.locator("[data-warning]").count()==0
    expect(monday).to_contain_text("Daily")
    monday.click()
    expect(v.locator("#drawer")).to_contain_text("0 of 1")
    pay()
    prepare_print(v)
    act(v,"printPay")
    assert_pdf_week(printed(page,v),0,{4:4})
    act(v,"closePay")
    commit(v)
    pay()
    tab_control(v, "handoverChoice").select_option("4/1")
    prepare_print(v)
    act(v,"printPay")
    assert_pdf_week(printed(page,v),0,{4:4})
    audit_events(page,v,navigate,request,"actual",rn,"completed","rowan.ellis",duty["id"],first=iso(1),last=iso(1))
    print("PASS MHR-149 correct Monday gap, Tuesday unflagged, staff publication, earlier issue, four care hours open and signed, correction audit/CSV",flush=True)

if __name__=="__main__":
    with sync_playwright() as p,launch_browser(p.chromium) as browser:
        if sys.argv[1]=="--postgres":
            with disposable_server() as (url,password):with_accounts(browser,url,password,workflow)
        else:with_accounts(browser,Path(sys.argv[1]).resolve().as_uri(),None,workflow)
