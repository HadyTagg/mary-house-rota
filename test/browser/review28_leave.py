"""Calendar dates of individual leave on a continuous overnight duty."""
from tab_controls import tab_control
import sys
from pathlib import Path
from playwright.sync_api import expect, sync_playwright
from findings import expect_duty_row, act, commit, disposable_server, launch_browser, tab
from handover_pdf import assert_pdf_week, prepare_print, printed
from review13 import iso, with_accounts
from review15 import audit_events

def run(page,v,signer,sview,reader,staff,navigate,request,decision):
    people=["MH001","MH002"]
    names={p["id"]:p["name"] for p in request(page,"rota")["people"]}
    def manager(w):
        navigate(page,"/manager?week="+str(w))
        expect(v.locator(".personrow").first).to_be_visible()
    def leave(w,pid):
        manager(w)
        tab(v,"leave")
        tab_control(v, "leaveStaff").select_option(pid)
    def issue(w):
        manager(w)
        act(v,"publish")
        v.locator("#pubReason").fill("Fictional overnight issue")
        commit(v)
        return request(page,"rota")["ledger"]["publications"][-1]
    def pdf(pid,week,values,signed):
        manager(3)
        tab(v,"payroll")
        v.locator("#payPerson").select_option(pid)
        if signed:
            tab_control(v, "handoverChoice").select_option("4/1")
        prepare_print(v)
        act(v,"printPay")
        assert_pdf_week(printed(page,v),week,values)
    decision("payrollWindow",start=0,length=4)
    for pid in people:
        request(page,"shift",dict(person=pid,kind="Night",day=27,parts=[[1230,480]]))
    check_duty=sys.argv[2]=="duty"
    if check_duty:
        pid=people[1]
        manager(3)
        tab(v,"payroll")
        v.locator("#payPerson").select_option(pid)
        shift=next(s for s in request(page,"rota")["shifts"] if s["person"]==pid)
        v.locator(f'[data-actual="{shift["id"]}"]').click()
        v.locator("#actStart").fill("20:30")
        v.locator("#actEnd").fill("08:00")
        v.locator("#actualDay").select_option("27")
        v.locator("#adjustReason").fill("Confirmed actual Night times")
        commit(v)
    old=issue(3)
    for pid,day in zip(people,[27,27 if check_duty else 28]):
        leave(day//7,pid)
        act(v,"teamLeave")
        v.locator("#leaveType").select_option("Compassionate leave")
        v.locator("#leaveDateMode").select_option("dates")
        v.locator("#leaveFrom").fill(iso(day))
        v.locator("#leaveTo").fill(iso(day))
        v.locator("#ls0").fill("02:00")
        v.locator("#le0").fill("04:00")
        expect(v.locator("#lh0")).to_have_value("2")
        commit(v)
    records=request(page,"rota")["ledger"]
    for b in records["bookings"]:
        assert b["rows"][0]["span"]==[28*1440+120,28*1440+240]
    results=[]
    for pid in people:
        amounts=[]
        for week in (3,4):
            leave(week,pid)
            amounts.append(v.locator(".leave-total strong").inner_text())
        results.append(amounts)
    print("Leave tab, 21–27 Dec / 28 Dec–3 Jan, from Sunday and Monday forms:",results,flush=True)
    for pid in people:
        leave(4,pid)
        tab_control(v, "leaveScope").select_option("all")
        item=v.locator(".listitem").filter(has_text=names[pid])
        expect(item).to_have_count(1)
        print("All dates:",item.inner_text(),flush=True)
    if not check_duty:
        assert results==[["0 h","2 h"],["0 h","2 h"]],results
    decision("target",day=28,band="Night",counts={"Registered nurse":2})
    pub=issue(4)
    if check_duty:
        navigate(reader,"/planner?week=4")
        cells=[staff.locator(".personrow").filter(has_text=names[pid]).locator("td").first for pid in people]
        print("Monday staff cells, planned and explicitly confirmed:",[c.inner_text() for c in cells],flush=True)
        for c in cells:
            expect(c.locator(".chip")).to_have_count(0)
            expect(c).not_to_contain_text("Compassionate")
        manager(3)
        for pid in people:
            slot=v.locator(".personrow").filter(has_text=names[pid]).locator("td").nth(6)
            expect(slot).to_contain_text("Compassionate leave")
            expect(slot).to_contain_text("02:00–04:00")
    assert any(g["day"]==28 and g["start"]==120 and g["end"]==240 and g["have"]==0 for g in pub["gaps"])
    issue(3)
    navigate(reader,"/planner?week=3")
    for pid in people:
        cell=staff.locator(".personrow").filter(has_text=names[pid]).locator("td").nth(6)
        expect_duty_row(cell,"Mon 28 Dec","Unavailable","02:00–04:00")
        expect_duty_row(cell,"Mon 28 Dec","On duty","04:00–08:00")
        expect(cell).not_to_contain_text("Compassionate")
        pdf(pid,3,{1:11.5,4:9.5,7:2},False)
    act(v,"closePay")
    commit(v)
    for pid in people:
        pdf(pid,3,{1:11.5,4:9.5,7:2},True)
        leave(4,pid)
        item=v.locator(".listitem").filter(has_text=names[pid])
        expect(item).to_contain_text("Mon 28 Dec")
        expect(item).to_contain_text("Signed off")
        audit_events(page,v,navigate,request,"booking",pid,"completed","rowan.ellis",first=iso(28),last=iso(28))
    assert old in request(page,"rota")["ledger"]["publications"]
    print("PASS",sys.argv[2],"exact gap, staff privacy, signed and open PDF and filtered audit CSV",flush=True)

if __name__=="__main__":
    with sync_playwright() as p,launch_browser(p.chromium) as browser:
        if sys.argv[1]=="--postgres":
            with disposable_server() as (url,password):
                with_accounts(browser,url,password,run)
        else:
            with_accounts(browser,Path(sys.argv[1]).resolve().as_uri(),None,run)
