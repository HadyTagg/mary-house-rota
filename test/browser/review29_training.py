"""MHR-153. Correct a retained attendance while the later course is signed."""
from tab_controls import tab_control
import sys
from pathlib import Path
from playwright.sync_api import expect, sync_playwright
from findings import act, commit, disposable_server, launch_browser, tab
from handover_pdf import assert_pdf_week, prepare_print, printed
from review13 import iso, next_future_week, with_accounts
from review15 import audit_events


def scenario(page,v,second,other,reader,staff,navigate,request,decision):
    start = next_future_week()
    day = start * 7 + 2
    a,b="MH001","MH002"
    state=lambda:request(page,"rota")
    names={p["id"]:p["name"] for p in state()["people"]}

    def manager(week):
        navigate(page,"/manager?week="+str(start+week))
        expect(v.locator(".personrow").first).to_be_visible()

    def panel(week):
        manager(week)
        tab(v,"training")
        v.locator(f'[data-session="{sid}"]').first.click()

    def attend(week,pid):
        panel(week)
        v.locator(f'[data-attend="{sid},{pid}"]').click()

    def issue(week):
        manager(week)
        act(v,"publish")
        v.locator("#pubReason").fill("Issue the reconciled learning")
        commit(v)
        return state()["ledger"]["publications"][-1]

    def published_cell(week,pid):
        navigate(reader,"/planner?week="+str(start+week))
        return staff.locator(".personrow").filter(has_text=names[pid]).locator("td").nth(2)

    def payroll(pid,version=None):
        manager(4)
        tab(v,"payroll")
        v.locator("#payPerson").select_option(pid)
        if version:
            tab_control(v, "handoverChoice").select_option(version)

    def pdf(pid,version,care,training):
        payroll(pid,version)
        prepare_print(v)
        act(v,"printPay")
        text=printed(page,v)
        assert names[pid] in text
        assert_pdf_week(text,0,{4:care,5:training})

    def sign():
        payroll(a)
        act(v,"closePay")
        commit(v)

    decision("payrollWindow",start=start+4,length=4)
    request(page,"shift",dict(person=a,day=day,kind="Early",parts=[[450,870]]))
    decision("target",day=day,band="Early",counts={"Registered nurse":1})
    sid=decision("session",title="Early workshop",day=day,mode="timed",start=540,end=600,people=[a,b])["session"]
    attend(0,a)
    commit(v)
    panel(0)
    v.locator("[data-editsession]").click()
    v.locator("#trTitle").fill("Later workshop")
    v.locator("#trDay").fill(iso(day+28))
    v.locator("#trStart").fill("10:00")
    v.locator("#trEnd").fill("11:00")
    commit(v)
    attend(4,a)
    expect(v.locator("#attDate")).to_have_value("original")
    commit(v)
    attend(4,b)
    commit(v)
    old=issue(0)
    expect(published_cell(0,a)).to_contain_text("09:00–10:00")
    later=issue(4)
    sign()
    frozen=state()["ledger"]["closed"]
    pdf(b,f"{start+8}/1",0,1)
    panel(4)
    expect(v.locator(f'[data-attend="{sid},{b}"]')).to_have_count(0)
    editable=v.locator(f'[data-attend="{sid},{a}"]')
    if not editable.count():
        refusal=decision("attendance",422,session=sid,person=a,attendanceMode="partial",attendStart=550,attendEnd=580,keepDate=True)
        print("Before fix: Record attendance hidden for retained 2 December. Server refusal:",refusal["error"],flush=True)
    expect(editable).to_be_visible()
    editable.click()
    v.locator("#attMode").select_option("partial")
    v.locator("#attStart").fill("09:10")
    v.locator("#attEnd").fill("09:40")
    commit(v)
    manager(0)
    v.locator(f'thead [data-day="{day}"]').click()
    expect(v.locator("#drawer")).to_contain_text("09:10–09:40")
    new=issue(0)
    assert [(g["start"]%1440,g["end"]%1440) for g in new["gaps"] if g["day"]==day and g["role"]=="Registered nurse"]==[(550,580)]
    expect(published_cell(0,a)).to_contain_text("09:10–09:40")
    expect(published_cell(4,b)).to_contain_text("10:00–11:00")
    audit_events(page,v,navigate,request,"attendance",a,"completed","rowan.ellis",sid,first=iso(day),last=iso(day))
    before=state()
    for person,keep in [(a,False),(b,True)]:
        refused=decision("attendance",422,session=sid,person=person,attendanceMode="absent",keepDate=keep)
        assert "locked" in refused["error"].lower()
    assert state()==before
    audit_events(page,v,navigate,request,"attendance",b,"blocked","rowan.ellis",sid,first=iso(day+28),last=iso(day+28))
    decision("payrollWindow",start=start,length=4)
    pdf(a,None,6.5,0.5)
    sign()
    pdf(a,f"{start+4}/1",6.5,0.5)
    pdf(b,f"{start+8}/1",0,1)
    retained=state()["ledger"]
    assert frozen in retained["periods"] and old in retained["publications"] and later in retained["publications"]
    print("PASS MHR-153: corrected week paid 6.5 care + 0.5 training. The later signed week retained 1 training hour. Published interval, staff privacy, historical issues and actor/date CSV verified.",flush=True)


if __name__=="__main__":
    with sync_playwright() as p,launch_browser(p.chromium) as br:
        if sys.argv[1]=="--postgres":
            with disposable_server() as (url,password):
                with_accounts(br,url,password,scenario)
        else:
            with_accounts(br,Path(sys.argv[1]).resolve().as_uri(),None,scenario)
