"""Reopen a payroll departure in the planner and compare its dated, signed outcome."""
from tab_controls import tab_control
from pathlib import Path
import sys
from playwright.sync_api import expect, sync_playwright
from findings import expect_duty_row, act, commit, disposable_server, launch_browser, tab
from review13 import iso, with_accounts
from review15 import audit_events
from handover_pdf import prepare_print, printed, assert_pdf_week

def run(page,v,signer,sv,reader,staff,navigate,request,decision):
    person="MH001"
    name=next(p["name"] for p in request(page,"rota")["people"] if p["id"]==person)
    def manager(w):
        navigate(page,"/manager?week="+str(w))
        expect(v.locator(".personrow").first).to_be_visible()
    def issue(w):
        manager(w)
        act(v,"publish")
        v.locator("#pubReason").fill("Fictional corrected departure")
        commit(v)
        return request(page,"rota")["ledger"]["publications"][-1]
    def edit(w):
        manager(w)
        v.locator(".personrow").filter(has_text=name).locator('[data-edit="'+s["id"]+'"]').first.click()
        v.locator("[data-sickness]").click()
    def payroll():
        manager(3)
        tab(v,"payroll")
        v.locator("#payPerson").select_option(person)
    def pdf(signed,care=6):
        payroll()
        if signed:tab_control(v, "handoverChoice").select_option("4/1")
        prepare_print(v)
        act(v,"printPay")
        assert_pdf_week(printed(page,v),3,{1:care+5,4:care,9:4,11:1})
    decision("payrollWindow",start=0,length=4)
    decision("target",day=28,band="Night",counts={"Registered nurse":1})
    request(page,"shift",dict(person=person,kind="Split",day=26,parts=[[1230,1410],[60,480]],secondDayOffset=1))
    s=request(page,"rota")["shifts"][0]
    payroll()
    v.locator('[data-actual="'+s["id"]+'"]').click()
    v.locator("#actualDay").select_option("27")
    v.locator("#actualSecondDay").select_option("1")
    v.locator("#adjustReason").fill("Corrected staff times")
    commit(v)
    payroll()
    v.locator('[data-paycredit="'+s["id"]+'"]').click()
    v.locator("#extraPaid").fill("1")
    v.locator("#extraReason").fill("Fictional travel allowance")
    commit(v)
    # Retain the original scenario: older releases stored a payroll departure
    # that the current planner must be able to reopen and amend.
    decision("departure",id=s["id"],absenceDay=28,finish=240,category="Sick leave",
             worked=360,leave=240,reason="Fictional departure")
    later=request(page,"shift",dict(person=person,kind="Late",day=28,parts=[[840,1260]]))
    before=issue(4)
    manager(4)
    monday=v.locator(".personrow").filter(has_text=name).locator("td").nth(0)
    expect(monday.locator("[data-edit]")).to_have_count(1)
    expect(monday.locator('[data-edit="'+later["id"]+'"]')).to_contain_text("Late")
    manager(3)
    saturday=v.locator(".personrow").filter(has_text=name).locator("td").nth(5)
    expect(saturday.locator("summary")).to_have_text("Sick · 4 h · Mon 28 Dec")
    expect(saturday.locator(".card-breakdown")).to_be_hidden()
    saturday.locator("summary").click()
    sick=saturday.locator(".card-timeline li").filter(has_text="Sick leave")
    expect(sick).to_contain_text("04:00–08:00")
    expect(sick).to_contain_text("4h")
    expect(saturday.locator(".timeline-date").last).to_have_text("Mon 28 Dec")
    edit(3)
    old=v.locator("#sickDate").input_value()
    preview=v.locator("#sickPreview").inner_text()
    print("Planner before save, absence day and preview:",repr(old),preview,flush=True)
    commit(v)
    ledger=request(page,"rota")["ledger"]
    record=next(a for a in ledger["actuals"] if a["id"]==s["id"])
    credits=[c["extraPaid"] for c in ledger["payCredits"] if c["id"]==s["id"]]
    print("Planner resave: care, sick, exceptional, sick duties:",record["minutes"],record["absence"]["minutes"],credits,record["absence"]["duties"],flush=True)
    assert old=="28" and "6 h worked" in preview and "Monday 28 December" in preview
    assert record["absence"]["duties"]==[[28*1440+240,28*1440+480]]
    assert record["minutes"]==360 and record["absence"]["minutes"]==240
    assert credits==[60]
    for w in (3,4):
        issue(w)
        navigate(reader,"/planner?week="+str(w))
        cell=staff.locator(".personrow").filter(has_text=name).locator("td").nth(5 if w==3 else 0)
        expect(cell.locator(".chip")).to_have_count(1)
        if w==4:
            expect(cell).to_contain_text("Late")
            expect(cell).not_to_contain_text("Unavailable")
        else:
            expect(cell.locator("summary")).to_contain_text("Unavailable · 4 h · Mon 28 Dec")
            cell.locator("summary").click()
            expect(cell.locator(".card-breakdown")).to_be_visible()
            expect(cell.locator(".card-timeline li").filter(has_text="01:00–04:00")).to_contain_text("Mon 28 Dec")
            expect(cell).to_contain_text("Unavailable")
            expect(cell).to_contain_text("04:00–08:00")
            expect(cell).not_to_contain_text("Sick")
    manager(4)
    v.locator('thead [data-day="28"]').click()
    carry=v.locator(".dayline").filter(has_text=name).filter(has_text="Split from Sat 26 Dec")
    expect(carry).to_contain_text("01:00–04:00")
    carry.locator("summary").click()
    expect(carry.locator(".card-timeline li").filter(has_text="Sick leave")).to_contain_text("04:00–08:00")
    for action in ["departure","booking"]:
        audit_events(page,v,navigate,request,action,person,"completed","rowan.ellis",first=iso(28),last=iso(28),record=s["id"])
    pdf(False)
    payroll()
    act(v,"closePay")
    commit(v)
    pdf(True)
    assert before in request(page,"rota")["ledger"]["publications"]
    for pid,chosen in [("MH002",None),("MH003",36),("MH004","whole")]:
        assigned=request(page,"shift",dict(person=pid,kind="Early",day=36,parts=[[450,870]]))
        if chosen=="whole":
            decision("actual",id=assigned["id"],category="Sick leave",minutes=420,reason="Fictional whole day")
        else:
            decision("departure",id=assigned["id"],absenceDay=chosen,finish=750,category="Sick leave",
                     worked=300,leave=120,reason="Fictional early departure")
        manager(5)
        v.locator('[data-edit="'+assigned["id"]+'"]').first.click()
        v.locator("[data-sickness]").click()
        if chosen=="whole":
            expect(v.locator("#sickMode")).to_have_value("whole")
            expect(v.locator("#sickPreview")).to_contain_text("0 h worked · 7 h sick")
        else:
            expect(v.locator("#sickMode")).to_have_value("left")
            expect(v.locator("#sickDate")).to_have_value("" if chosen is None else str(chosen))
            expect(v.locator("#sickPreview")).to_contain_text("5 h worked · 2 h sick")
        commit(v)
        saved=next(a for a in request(page,"rota")["ledger"]["actuals"] if a["id"]==assigned["id"])
        assert (saved["minutes"],saved["absence"]["minutes"])==((0,420) if chosen=="whole" else (300,120))
    print("PASS Monday planner, dated staff issue, 6 care + 4 sick + 1 exceptional, both PDF routes and audit",flush=True)

def cancellation(page,v,signer,sv,reader,staff,navigate,request,decision):
    names={p["id"]:p["name"] for p in request(page,"rota")["people"]}
    def manager(w):
        navigate(page,"/manager?week="+str(w))
        expect(v.locator(".personrow").first).to_be_visible()
    def issue(w):
        manager(w)
        act(v,"publish")
        v.locator("#pubReason").fill("Compare the absence with the restored duty")
        commit(v)
        return request(page,"rota")["ledger"]["publications"][-1]
    def leave(w,pid):
        manager(w)
        tab(v,"leave")
        tab_control(v, "leaveStaff").select_option(pid)
    decision("payrollWindow",start=0,length=4)
    for pid,day in [("MH001",27),("MH002",28),("MH003",27)]:
        request(page,"shift",dict(person=pid,kind="Night",day=27,parts=[[1230,480]]))
        leave(day//7,pid)
        act(v,"teamLeave")
        v.locator("#leaveType").select_option("Compassionate leave")
        v.locator("#leaveDateMode").select_option("dates")
        v.locator("#leaveFrom").fill(iso(day))
        v.locator("#leaveTo").fill(iso(day))
        v.locator("#ls0").fill("22:00" if pid=="MH003" else "02:00")
        v.locator("#le0").fill("00:00" if pid=="MH003" else "04:00")
        commit(v)
    old_issue=issue(4)
    for pid in ["MH001","MH002","MH003"]:
        leave(3 if pid=="MH003" else 4,pid)
        item=v.locator(".listitem").filter(has_text=names[pid])
        label="Sun 27 Dec" if pid=="MH003" else "Mon 28 Dec"
        expect(item).to_contain_text(label)
        item.locator("[data-cancelbooking]").click()
        message=v.locator("#drawer").inner_text()
        print("Cancellation confirmation",pid,message,flush=True)
        assert label+" (2 h)" in message
        commit(v)
        leave(3 if pid=="MH003" else 4,pid)
        expect(v.locator(".leave-total strong")).to_have_text("0 h")
        manager(3)
        tab(v,"payroll")
        v.locator("#payPerson").select_option(pid)
        prepare_print(v)
        act(v,"printPay")
        assert_pdf_week(printed(page,v),3,{1:11.5,4:11.5,7:0})
    republished=issue(4)
    assert old_issue in request(page,"rota")["ledger"]["publications"] and old_issue!=republished
    issue(3)
    navigate(reader,"/planner?week=3")
    for pid in ["MH001","MH002","MH003"]:
        cell=staff.locator(".personrow").filter(has_text=names[pid]).locator("td").nth(6)
        expect_duty_row(cell,"Mon 28 Dec","On duty","00:00–08:00")
        expect(cell).not_to_contain_text("Unavailable")
        date=iso(27 if pid=="MH003" else 28)
        audit_events(page,v,navigate,request,"booking",pid,"completed","rowan.ellis",first=date,last=date)
    manager(3)
    tab(v,"payroll")
    act(v,"closePay")
    commit(v)
    for pid in ["MH001","MH002","MH003"]:
        manager(3)
        tab(v,"payroll")
        v.locator("#payPerson").select_option(pid)
        tab_control(v, "handoverChoice").select_option("4/1")
        prepare_print(v)
        act(v,"printPay")
        assert_pdf_week(printed(page,v),3,{1:11.5,4:11.5,7:0})
    print("PASS confirmation, restored staff issue and 11.5 care for both entry routes in open/signed PDFs",flush=True)

if __name__=="__main__":
    scenario = cancellation if "--cancel" in sys.argv else run
    with sync_playwright() as p,launch_browser(p.chromium) as browser:
        if sys.argv[1]=="--postgres":
            with disposable_server() as (url,password):
                with_accounts(browser,url,password,scenario)
        else:with_accounts(browser,Path(sys.argv[1]).resolve().as_uri(),None,scenario)
