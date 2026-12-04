"""A short rostered duty must return after cancelling sickness, with the latest allowance."""
from datetime import date, datetime
from zoneinfo import ZoneInfo
import sys
from pathlib import Path
from playwright.sync_api import expect, sync_playwright
from findings import act, commit, disposable_server, launch_browser, tab
from handover_pdf import prepare_print, printed, assert_pdf_week
from review13 import iso, with_accounts
from review15 import audit_events


def workflow(page, view, second, other, reader, staff, navigate, request, decision):
    nurse = "MH001"
    # Live staffing checks omit past dates. Exercise a future Monday on every run.
    epoch = date.fromisoformat(iso(0))
    today = datetime.now(ZoneInfo("Europe/London")).date()
    week = max(0, (today - epoch).days // 7 + 1)
    day = week * 7
    monday = date.fromisoformat(iso(day)).strftime("%a %-d %b")

    def manager():
        navigate(page, f"/manager?week={week}")
        expect(view.locator(".personrow").first).to_be_visible()

    def pay():
        manager()
        tab(view, "payroll")
        view.locator("#payPerson").select_option(nurse)

    def issue():
        manager()
        act(view, "publish")
        view.locator("#pubReason").fill("Fictional handover")
        commit(view)
        return request(page, "rota")["ledger"]["publications"][-1]

    def staff_cell():
        navigate(reader, f"/planner?week={week}")
        return staff.locator(".personrow").filter(has_text="Orla Fenwick").locator("td").first

    def printed_week():
        prepare_print(view)
        act(view, "printPay")
        assert_pdf_week(printed(page, view), 0, {1:.5,4:0,9:0,11:.5})

    decision("payrollWindow",start=week,length=4)
    decision("target",day=day,band="Early",counts={"Registered nurse":1})
    duty=request(page,"shift",dict(person=nurse,day=day,kind="Early",parts=[[450,455]]))
    key=duty["id"]
    first=issue()
    expect(staff_cell()).to_contain_text("07:30–07:35")
    # A pre-existing whole-shift sickness must still be correctable after an independent pay decision.
    decision("actual",id=key,category="Care worked",minutes=0,start=450,end=455,noWork=False,reason="Five minutes worked")
    decision("actual",id=key,category="Sick leave",minutes=0,reason="Historical payroll sickness")
    pay()
    view.locator(f'[data-paycredit="{key}"]').click()
    view.locator("#extraPaid").fill("0.5")
    view.locator("#extraReason").fill("Private fictional allowance")
    commit(view)
    sick=issue()
    expect(staff_cell()).to_contain_text("Unavailable")
    manager()
    view.locator(f'[data-edit="{key}"]').first.click()
    view.get_by_role("button",name="Amend sickness",exact=True).click()
    view.locator("[data-clearlegacy]").click()
    view.locator("#clearReason").fill("Verified five minute attendance")
    commit(view)
    final=issue()
    issue_gaps=[(g["start"],g["end"],g["have"]) for g in final["gaps"] if g["day"]==day and g["role"]=="Registered nurse"]
    manager()
    view.locator(f'[data-day="{day}"]').first.click()
    day_panel=view.locator("#drawer")
    day_panel.locator(".planner-card summary").click()
    expect(day_panel.locator(".card-timeline li").filter(has_text="Worked")).to_contain_text("07:30–07:35")
    day_text=day_panel.inner_text()
    manager()
    tab(view,"checks")
    checks=view.locator(".issue-card").filter(has_text=monday).filter(has_text="Early").first.inner_text()
    staff_text=staff_cell().inner_text()
    pay()
    printed_week()
    act(view,"closePay")
    commit(view)
    expect(view.locator(".period-dates")).to_contain_text("Signed v1")
    printed_week()
    state=request(page,"rota")
    assert first in state["ledger"]["publications"] and sick in state["ledger"]["publications"]
    changes=audit_events(page,view,navigate,request,"clearSickness",nurse,"completed","rowan.ellis",key,first=iso(day),last=iso(day))
    assert len(changes)>=1 and "Private fictional allowance" not in str(changes)
    prints=audit_events(page,view,navigate,request,"View print payroll",nurse,"completed","rowan.ellis")
    assert sorted(row["record"] for row in prints)==[f"{week+4}/1","open"]
    print("MHR-157", "issue gaps",issue_gaps,"staff",staff_text,"manager",day_text[:700],
          "printed open/signed care=0 sick=0 exceptional=0.5",flush=True)
    assert issue_gaps==[(455,870,0)] and "07:30–07:35" in staff_text
    assert "07:35–14:30" in checks
    print("PASS exact five-minute return, independent allowance, both issues, dated audit and signed PDF",flush=True)


if __name__=="__main__":
    with sync_playwright() as p, launch_browser(p.chromium) as browser:
        if sys.argv[1]=="--postgres":
            with disposable_server() as (url,password):
                with_accounts(browser,url,password,workflow)
        else:
            with_accounts(browser,Path(sys.argv[1]).resolve().as_uri(),None,workflow)
