"""MHR-148. A shortened Sunday duty and independently booked Monday training."""
from tab_controls import tab_control
import sys
from pathlib import Path
from playwright.sync_api import expect, sync_playwright
from findings import act, commit, disposable_server, launch_browser, tab
from handover_pdf import assert_pdf_week, prepare_print, printed
from review13 import iso, with_accounts
from review15 import audit_events


def scenario(page,v,second,other,reader,staff,navigate,request,decision):
    a,b,c="MH001","MH002","MH003"
    names={p["id"]:p["name"] for p in request(page,"rota")["people"]}

    def manager(week):
        navigate(page,"/manager?week="+str(week))
        expect(v.locator(".personrow").first).to_be_visible()

    def payroll(person,version=None):
        manager(3)
        tab(v,"payroll")
        v.locator("#payPerson").select_option(person)
        if version:
            tab_control(v, "handoverChoice").select_option(version)

    def pdf(person,version,week,expected):
        payroll(person,version)
        prepare_print(v)
        act(v,"printPay")
        text=printed(page,v)
        assert names[person] in text
        assert_pdf_week(text,week,expected)

    def sign():
        payroll(a)
        act(v,"closePay")
        commit(v)

    def book(person):
        manager(4)
        tab(v,"training")
        act(v,"bookTraining")
        v.locator("#trTitle").fill("Monday workshop "+person)
        v.locator("#trStart").fill("07:00")
        v.locator("#trEnd").fill("08:00")
        v.locator(f'[name="trPeople"][value="{person}"]').check()
        return v.locator('[data-action="commitDecision"]')

    def attend(person,course):
        manager(4)
        tab(v,"training")
        v.locator(f'[data-session="{course}"]').first.click()
        v.locator(f'[data-attend="{course},{person}"]').click()
        commit(v)

    def check_issue(week,person,day,text):
        manager(week)
        act(v,"publish")
        v.locator("#pubReason").fill("Confirm actual finish")
        commit(v)
        navigate(reader,"/planner?week="+str(week))
        cell=staff.locator(".personrow").filter(has_text=names[person]).locator("td").nth(day)
        expect(cell).to_contain_text(text)

    decision("payrollWindow",start=0,length=4)
    for person,finish in [(a,"00:00"),(b,"07:00"),(c,"07:01")]:
        duty=request(page,"shift",dict(person=person,day=27,kind="Night",parts=[[1230,480]]))
        payroll(person)
        v.locator('[data-actual="'+duty["id"]+'"]').click()
        v.locator("#actStart").fill("20:30")
        v.locator("#actEnd").fill(finish)
        v.locator("#actualDay").select_option("27")
        v.locator("#adjustReason").fill("Observed finish")
        commit(v)

    # Confirm a course against the second employee before the first signature.
    book(b)
    commit(v)
    sid=request(page,"rota")["sessions"][-1]["id"]
    attend(b,sid)
    check_issue(3,a,6,"20:30–00:00")
    sign()
    saved=request(page,"rota")
    pdf(a,"4/1",3,{4:3.5,5:0})
    button=book(a)
    if button.is_disabled():
        msg=decision("session",422,people=[a],title="Monday workshop "+a,day=28,mode="timed",start=420,end=480)["error"]
        print("Post-signature booking form:",v.locator("#decisionError").inner_text(),"server:",msg,flush=True)
        assert "locked" in msg.lower()
    expect(button).to_be_enabled()
    commit(v)
    sid_a=request(page,"rota")["sessions"][-1]["id"]
    attend(a,sid_a)
    attend(b,sid)
    button=book(c)
    expect(button).to_be_disabled()
    before=request(page,"rota")
    refusal=decision("session",422,title="True overlap",people=[c],day=28,mode="timed",start=420,end=480)
    assert "locked" in refusal["error"].lower() and before==request(page,"rota")
    for d in (27,28):
        audit_events(page,v,navigate,request,"session",c,"blocked","rowan.ellis",first=iso(d),last=iso(d))
    check_issue(4,a,0,"Monday workshop "+a)
    audit_events(page,v,navigate,request,"attendance",a,"completed","rowan.ellis",sid_a,first=iso(28),last=iso(28))
    decision("payrollWindow",start=4,length=4)
    pdf(a,None,0,{4:0,5:1})
    sign()
    pdf(a,"8/1",0,{4:0,5:1})
    pdf(b,"8/1",0,{4:0,5:1})
    pdf(a,"4/1",3,{4:3.5,5:0})
    assert saved["ledger"]["closed"] in request(page,"rota")["ledger"]["periods"]
    print("PASS MHR-148. Signed 3.5 Sunday care and 1 Monday training. Boundary at 07:00 allowed; 07:01 retained the signed-period lock, matching actor/date CSV and preserved earlier report.",flush=True)


if __name__=="__main__":
    with sync_playwright() as p,launch_browser(p.chromium) as br:
        if sys.argv[1]=="--postgres":
            with disposable_server() as (url,password):
                with_accounts(br,url,password,scenario)
        else:
            with_accounts(br,Path(sys.argv[1]).resolve().as_uri(),None,scenario)
