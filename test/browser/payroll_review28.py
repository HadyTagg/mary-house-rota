"""MHR-150. Retain the last recorded weekend credit while attendance is under review."""
from tab_controls import tab_control
import sys
from pathlib import Path

from playwright.sync_api import expect, sync_playwright
from findings import act, commit, disposable_server, launch_browser, tab
from handover_pdf import assert_pdf_week, prepare_print, printed
from review13 import with_accounts
from review15 import audit_events


def workflow(page, view, second, other, reader, staff, navigate, request, decision):
    person = "MH001"
    def manager():
        navigate(page, "/manager?week=0")
        expect(view.locator(".personrow").first).to_be_visible()
    def pay(version=None):
        manager()
        tab(view, "payroll")
        view.locator("#payPerson").select_option(person)
        if version:
            tab_control(view, "handoverChoice").select_option(version)
    def pdf(version, care, training, weekend):
        pay(version)
        prepare_print(view)
        act(view, "printPay")
        assert_pdf_week(printed(page, view), 0, {1:care + training,4:care,5:training,10:weekend})
    def issue():
        manager()
        act(view, "publish")
        view.locator("#pubReason").fill("Fictional team handover")
        commit(view)
    def staff_hours():
        navigate(reader, "/planner?week=0")
        return staff.locator(".personrow").filter(has_text="Orla Fenwick").locator("td").nth(4)
    shift=request(page,"shift",dict(person=person,day=4,kind="Custom",parts=[[840,1080]]))
    decision("payrollWindow", start=0, length=4)
    pay()
    view.locator(f'[data-actual="{shift["id"]}"]').click()
    view.locator("#actStart").fill("14:00")
    view.locator("#actEnd").fill("18:00")
    view.locator("#adjustReason").fill("Fictional verified Friday attendance")
    commit(view)
    session=decision("session", title="Practice workshop", day=4, mode="timed", start=900, end=960, people=[person])["session"]
    decision("attendance",session=session,person=person,attendanceMode="full")
    issue()
    expect(staff_hours()).to_contain_text("16:00–18:00")
    decision("close",start=0,weeks=4)
    pdf("4/1",3,1,3)
    decision("unlock",weeks=4,version=1,reason="Fictional review of plan and actual finish")
    manager()
    view.locator(f'[data-edit="{shift["id"]}"]').first.click()
    view.locator("#end0").fill("17:45")
    act(view,"save")
    expect(view.locator("#drawer")).to_be_hidden()
    pay()
    view.locator(f'[data-actual="{shift["id"]}"]').click()
    stored=next(a for a in request(page,"rota")["ledger"]["actuals"] if a["id"]==shift["id"])
    warning=view.locator("#drawer .impact").inner_text()
    print("Recorded weekend minutes:",stored["weekend"],"Quarter-hour review message:",warning,flush=True)
    assert stored["review"] and stored["weekend"]==240
    assert "4 weekend hours before training deductions" in warning,warning
    view.locator("#actEnd").fill("17:45")
    expect(view.locator("#actualPremium")).to_contain_text("3.75 weekend hours before training deductions")
    view.locator("#adjustReason").fill("Verified actual finish")
    commit(view)
    issue()
    expect(staff_hours()).to_contain_text("16:00–17:45")
    pdf(None,2.75,1,2.75)
    decision("close",start=0,weeks=4,resignVersion=1)
    pdf("4/2",2.75,1,2.75)
    pdf("4/1",3,1,3)
    audit_events(page,view,navigate,request,"actual",person,"completed","rowan.ellis",shift["id"])
    # A genuine zero remains visible when a Thursday duty is reviewed.
    decision("payrollWindow",start=4,length=4)
    plain=request(page,"shift",dict(person=person,day=31,kind="Custom",parts=[[840,1080]]))
    decision("actual",id=plain["id"],category="Care worked",start=840,end=1080,minutes=240,reason="Factual Thursday attendance")
    navigate(page,"/manager?week=4")
    view.locator(f'[data-edit="{plain["id"]}"]').first.click()
    view.locator("#end0").fill("17:45")
    act(view,"save")
    expect(view.locator("#drawer")).to_be_hidden()
    pay()
    view.locator(f'[data-actual="{plain["id"]}"]').click()
    expect(view.locator("#drawer .impact")).to_contain_text("0 weekend hours before training deductions")
    print("PASS MHR-150: old credit 4 h before training, new credit 3.75 h; paid weekend 3 h in v1 and 2.75 h in v2. Issued hours, audit and CSV verified.")

if __name__=="__main__":
    with sync_playwright() as p, launch_browser(p.chromium) as browser:
        if sys.argv[1]=="--postgres":
            with disposable_server() as (url,password):
                with_accounts(browser,url,password,workflow)
        else:
            with_accounts(browser,Path(sys.argv[1]).resolve().as_uri(),None,workflow)
