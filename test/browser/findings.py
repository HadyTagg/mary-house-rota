"""Chromium acceptance run. Uses a fresh local database or a fresh standalone browser context."""
import csv
import json
import os
import re
import socket
import subprocess
import sys
import tempfile
import time
from contextlib import contextmanager
from pathlib import Path
from playwright.sync_api import expect, sync_playwright

ROOT=Path(__file__).resolve().parents[2]

def port():
    with socket.socket() as sock:
        sock.bind(("127.0.0.1",0))
        return sock.getsockname()[1]

@contextmanager
def disposable_server(prepare=None):
    with tempfile.TemporaryDirectory(prefix="mh-review-") as directory:
        env=dict(os.environ,ROTA_DATA=directory,PORT=str(port()),ROTA_PG_PORT=str(port()))
        env.pop("DATABASE_URL",None)
        if prepare:prepare(env,ROOT)
        with tempfile.TemporaryFile(mode="w+") as log:
            proc=subprocess.Popen(["node","server.mjs"],env=env,cwd=ROOT,stdout=log,stderr=log)
            try:
                for _ in range(300):
                    log.seek(0)
                    if "Mary House test build:" in log.read(): break
                    if proc.poll() is not None: raise RuntimeError("Test server exited")
                    time.sleep(.1)
                password=next(Path(directory).glob("test-logins-*")).read_text().splitlines()[1].split()[-1]
                yield "http://127.0.0.1:"+env["PORT"],password
            finally:
                proc.terminate();proc.wait(timeout=20)

def login(v,user,password):
    v.locator("#username").fill(user);v.locator("#password").fill(password);v.locator("#loginForm button").click()

def open_audit_filters(view,advanced=True):
    view.locator("#auditFilters").wait_for(state="attached")
    toggle=view.locator("#auditFilterToggle")
    if toggle.is_visible() and toggle.get_attribute("aria-expanded")=="false":
        toggle.click()
    dates=view.locator(".audit-advanced")
    if advanced and dates.get_attribute("open") is None:
        dates.locator("summary").click()

def open_audit_record(row):
    row.locator(":scope > summary").click()
    row.get_by_text("Technical record",exact=True).click()

def act(v,name):
    button = v.locator('[data-action="'+name+'"]').first
    if name == "printPay" and not button.is_visible():
        v.get_by_text("Handover options", exact=True).click()
    button.click()

def tab(v,name):
    v.locator('.tab[data-action="'+name+'"]').click()

def set_exceptional_hours(view, value):
    if not view.locator("#extraPaid").is_visible():
        view.locator("#additionalPay summary").click()
    view.locator("#extraPaid").fill(value)

def set_attendee(view, person, selected=True):
    view.locator('[data-staff-picker-for="trPeople"]').click()
    picker = view.get_by_role("dialog",name="Choose attendees")
    picker.get_by_role("searchbox").fill(person)
    worker = picker.locator(".staff-picker-results button",has_text=person)
    if (worker.get_attribute("aria-pressed") == "true") != selected:
        worker.click()
    picker.get_by_role("button",name="Apply selection").click()

def commit(v):
    act(v,"commitDecision");expect(v.locator("#drawer")).to_be_hidden()

def expect_duty_row(cell,date,label,time):
    # A timeline prints the civil date once for each group of rows.
    expect(cell.locator(".card-timeline").first).to_be_attached()
    rows=cell.locator(".card-timeline").evaluate_all("""timelines=>timelines.flatMap(timeline=>{
        let date;
        return Array.from(timeline.children,row=>{
            date=row.querySelector(".timeline-date")?.textContent ?? date;
            return [date,row.querySelector(".timeline-label").textContent,row.querySelector(".timeline-clock").textContent];
        });
    })""")
    assert [date,label,time] in rows,rows

def check_report(page,expected,week=1):
    row=page.locator(".payScroll tbody tr").nth(week-1).locator("td")
    vals=[float(v) for v in row.all_text_contents()]
    for index,val in expected.items():assert vals[index]==val,(vals,expected)
    page.evaluate("window.print=()=>window.printedRota=document.querySelector('.payScroll table').innerText")
    act(page,"printPay");page.wait_for_function("window.printedRota")
    with tempfile.TemporaryDirectory() as tmp:
        pdf=Path(tmp)/"handover.pdf";page.pdf(path=str(pdf));assert pdf.read_bytes().startswith(b"%PDF")
        rendered=subprocess.check_output(["pdftotext","-layout",str(pdf),"-"],text=True)
        first_week=rendered.split(f"Week {week} ·",1)[1].split(f"Week {week+1} ·",1)[0]
        lines=[re.findall(r"(?<!\S)-?\d+(?:\.\d+)?(?!\S)",line) for line in first_week.splitlines()]
        assert any([float(n) for n in line[-len(vals):]]==vals for line in lines),first_week

def server_checks(browser,staff_browser,base,password,new_findings=False):
    page=browser.new_page(viewport={"width":1500,"height":900})
    page.set_default_timeout(5000)
    page.goto(base);login(page,"rowan.ellis",password)
    expect(page.locator(".personrow").first).to_be_visible()
    def manager(week=0):
        page.goto(base+"/manager?week="+str(week))
        expect(page.locator(".personrow").first).to_be_visible()
    def api(endpoint,value=None,expected=200):
        route=base+"/api/"+endpoint
        result=page.request.get(route) if value is None else page.request.post(route,data=value)
        assert result.status==expected,(endpoint,result.status,result.text())
        return result.json()
    def state():return api("rota")
    def decision(kind,expected=200,**fields):
        return api("decision",dict(type=kind,rev=state()["ledger"]["rev"],**fields),expected)
    def allocation(person,day,start=450,end=870,kind="Early"):
        return api("shift",dict(person=person,day=day,kind=kind,parts=[[start,end]]))
    def search(**filters):return api("audit",dict(export=True,**filters))["rows"]
    def payroll(person):
        tab(page,"payroll");page.locator("#payPerson").select_option(person)
    def report(expected):check_report(page,expected)
    def publish():
        act(page,"publish");page.locator("#pubReason").fill("Fictional gap rehearsal");commit(page)
    def broken_refresh(commit_action):
        page.route("**/api/rota",lambda route:route.abort(),times=1)
        commit_action()
        expect(page.locator("#drawer")).to_contain_text("saved")
        expect(page.locator('[data-action="commitDecision"]')).to_have_count(0)
        act(page,"recoverSaved");expect(page.locator("#drawer")).to_be_hidden()

    manager()
    # Create a staff login in the manager account window, then sign in separately.
    page.goto(base+"/accounts");page.locator("#create").click()
    page.locator("#person").select_option("MH050");page.locator("#newName").fill("fixture.reader")
    page.locator("#settings button.primary").click();temp=page.locator(".credential").inner_text()
    staff=staff_browser.new_page(viewport={"width":390,"height":844});staff.goto(base)
    staff.set_default_timeout(6000)
    login(staff,"fixture.reader",temp);expect(staff.locator("h1")).to_have_text("Set your password")
    staff.locator("#password").fill("Test-Staff-Only-321");staff.locator("#loginForm button").click()
    expect(staff.locator("#jumpWeek")).to_be_visible()
    def staffcell(person):
        staff.goto(base+"/planner?week=0")
        row=staff.locator(".personrow").filter(has_text=person)
        expect(row).to_have_count(1)
        return row.locator("td").first

    if new_findings:
        if new_findings==14:
            from review14 import run
        elif new_findings==13:
            from review13 import run
        elif new_findings==12:
            from review12 import run
        elif new_findings==11:
            from review11 import run
        elif new_findings==10:
            from review10 import run
        elif new_findings==9:
            from review9 import run
        elif new_findings==8:
            from review8 import run
        elif new_findings==7:
            from review7 import run
        elif new_findings==6:
            from review6 import run
        elif new_findings==5:
            from review5 import run
        elif new_findings==4:
            from review4 import run
        else:
            from review3 import run
        run(page,staff,base,manager,api,state,decision,allocation,payroll,report,publish,act,tab,commit)
        staff.close();page.close()
        return

    manager()
    person=next(p for p in state()["people"] if p["role"]=="Registered nurse")
    pid=person["id"];name=person["name"]
    decision("payrollWindow",start=0,length=4)
    decision("target",band="Early",day=0,counts={"Registered nurse":1})
    s=allocation(pid,0)
    manager();payroll(pid)
    page.locator('[data-actual="'+s["id"]+'"]').click()
    page.locator("#actStart").fill("10:30");page.locator("#actEnd").fill("14:30")
    page.locator("#adjustReason").fill("Late start at 10:30");commit(page)
    tab(page,"leave");act(page,"teamLeave");page.locator("#chooseLeaveStaff").select_option(pid)
    page.locator("#leaveDateMode").select_option("dates")
    page.locator("#leaveChoice0").select_option("off")
    page.locator("#ls0").fill("12:30");page.locator("#le0").fill("14:30")
    broken_refresh(lambda:act(page,"commitDecision"))
    assert len(state()["ledger"]["bookings"])==1
    manager();page.locator('thead [data-day="0"]').click()
    expect(page.locator(".dayline").filter(has_text=name)).to_contain_text("10:30–12:30")
    early=page.locator(".issue-card").filter(has_text="Early")
    assert early.count()==2
    assert "07:30–10:30" in early.first.inner_text() and "12:30–14:30" in early.last.inner_text()
    act(page,"close");publish();expect(staffcell(name)).to_contain_text("10:30–12:30")
    payroll(pid);report({1:4,4:2,6:2})
    tab(page,"leave");page.locator('[data-cancelbooking]').first.click();commit(page)
    manager();page.locator('thead [data-day="0"]').click();expect(page.locator(".dayline").filter(has_text=name)).to_contain_text("10:30–14:30")
    act(page,"close");print("PASS MHR-001 leave, exact day deficits, staff issue, handover, print and cancellation",flush=True)

    # A separate, non-overlapping period for role checks.
    rn=next(p for p in state()["people"] if p["role"]=="Registered nurse" and p["id"]!=pid)
    allocation(rn["id"],35)
    def set_role(role):
        decision("profile",person=rn["id"],name=rn["name"],sex="Not recorded",role=role,roleDay=35)
    set_role("Support worker")
    def rn_gap():
        manager(5)
        expect(page.locator('[data-edit]').filter(has_text="Role").first).to_be_visible()
        page.locator('thead [data-day="35"]').click()
        card=page.locator(".issue-card").filter(has_text="Registered Nurse").filter(has_text="Early")
        expect(card).to_contain_text("07:30–14:30");expect(card).to_contain_text("0 of 1")
        card.locator("summary").click();expect(card).to_contain_text("Nobody counted")
    rn_gap();decision("close",start=5,weeks=9);rn_gap()
    decision("unlock",weeks=9,version=1,reason="Test role validation");rn_gap()
    decision("close",start=5,weeks=9,resignVersion=1);rn_gap()
    decision("unlock",weeks=9,version=2,reason="Restore test role");set_role("Registered nurse")
    manager(5);page.locator('thead [data-day="35"]').click();expect(page.locator(".issue-card").filter(has_text="Early")).to_have_count(0)
    print("PASS MHR-002 unchanged 0/1 RN and empty counted list through two signatures, then corrected role",flush=True)

    # Ordinary adjustment route rejects managed leave records on both sides of a work booking.
    for row in [dict(day=2,leave=420),dict(day=0,creditShift=s["id"],leave=420)]:
        decision("booking",category="Annual leave",person=pid,rows=[row])
        book=state()["ledger"]["bookings"][-1]
        decision("actual",422,id=book["rows"][0]["key"],category="Care worked",minutes=0,reason="Should be blocked")
        decision("booking",id=book["id"],rows=[dict(row,leave=210)])
    print("PASS MHR-004 protected standalone and alongside-work pay records after reload",flush=True)

    train="MH040";learner=next(p["name"] for p in state()["people"] if p["id"]==train)
    allocation(train,0,540,600)
    manager();tab(page,"training");act(page,"bookTraining")
    page.locator("#trTitle").fill("Practice workshop");page.locator("#trEnd").fill("10:00")
    set_attendee(page,train)
    broken_refresh(lambda:act(page,"commitDecision"))
    work=next(s for s in state()["sessions"] if s["title"]=="Practice workshop")
    def attendance(mode):
        manager();tab(page,"training")
        page.locator('[data-session="'+work["id"]+'"]').first.click()
        page.locator("[data-attend]").click();page.locator("#attMode").select_option(mode)
        if mode=="partial":
            page.locator("#attStart").fill("09:15");page.locator("#attEnd").fill("09:45")
        commit(page)
    manager();publish();expect(staffcell(learner)).to_contain_text("Booked")
    attendance("absent");manager();publish()
    expect(staffcell(learner)).to_contain_text("09:00–10:00")
    expect(staffcell(learner)).not_to_contain_text("Training")
    attendance("partial");manager();act(page,"publish")
    act(page,"commitDecision");expect(page.locator("#decisionError")).to_contain_text("reason")
    expect(page.locator('[data-action="commitDecision"]')).to_be_enabled()
    page.locator("#pubReason").fill("Fictional review")
    issues=len(state()["ledger"]["publications"]);broken_refresh(lambda:act(page,"commitDecision"))
    assert len(state()["ledger"]["publications"])==issues+1
    sc=staffcell(learner);expect(sc).to_contain_text("09:15–09:45");expect(sc).to_contain_text("09:00–09:15 / 09:45–10:00");expect(sc).to_contain_text("Attended")
    print("PASS MHR-005 and MHR-011 single training booking and publication, phone staff view",flush=True)

    def workshop(person,day,start,end,context="auto",expected=200,**extra):
        decision("session",expected,title="Retained workshop",mode="timed",context=context,day=day,start=start,end=end,people=[person],**extra)
        if expected==200:return state()["sessions"][-1]["id"]
    who="MH041"; wid=workshop(who,0,600,660)
    decision("attendance",session=wid,person=who,attendanceMode="full")
    workshop(who,1,600,660,id=wid)
    decision("attendance",session=wid,person=who,attendanceMode="full",keepDate=True)
    workshop(who,0,600,660,expected=422)
    who2="MH042";care=allocation(who2,0);wid2=workshop(who2,0,870,930,"separate")
    decision("attendance",session=wid2,person=who2,attendanceMode="full")
    decision("actual",422,id=care["id"],category="Care worked",start=450,end=930,minutes=480,reason="Conflicting extension")
    decision("actual",id=care["id"],category="Care worked",start=450,end=870,minutes=420,reason="Reconciled")
    decision("contract",person=who2,week=0,pattern=[420],once=True)
    manager();payroll(who2);report({0:7,1:8,3:1,4:7,5:1})
    act(page,"closePay");broken_refresh(lambda:act(page,"commitDecision"))
    expect(page.locator(".period-dates")).to_contain_text("Signed v1")
    report({0:7,1:8,3:1,4:7,5:1});payroll(who);report({1:1,4:0,5:1})
    assert len([v for v in state()["ledger"]["periods"] if v["start"]==0])==1
    print("PASS MHR-003 A/B signed reports, overtime, print and MHR-011 signed-version recovery",flush=True)

    # All following work uses open weeks outside the signed periods.
    decision("role",name="Visiting Practitioner");role=state()["ledger"]["roleList"][-1]["id"]
    decision("target",day=84,band="Early",counts={role:1})
    decision("target",day=84,band="Night",counts={"Registered nurse":1})
    manager(12)
    expect(page.locator('[data-group="'+role+'"]')).to_have_count(0)
    tab(page,"checks")
    expect(page.locator(".issue-card").filter(has_text="Visiting Practitioner needed")).to_have_count(7)
    tab(page,"rota")
    for day,window in [(84,"20:30–00:00"),(85,"00:00–08:00")]:
        page.locator('thead [data-day="'+str(day)+'"]').click()
        card=page.locator(".issue-card").filter(has_text="Night").filter(has_text=window).first
        expect(card).to_be_visible();card.get_by_role("button",name="Add cover").click()
        start,end=window.split("–");expect(page.locator("#start0")).to_have_value(start);expect(page.locator("#end0")).to_have_value(end)
        act(page,"close")
    print("PASS MHR-006 all seven unstaffed-role checks and both civil-day gap actions",flush=True)

    decision("close",start=-4,weeks=0);decision("unlock",weeks=0,version=1,reason="November review")
    old=allocation("MH010",-7)
    moved=api("shift",dict(old,day=7*14))
    night=allocation("MH011",96,1230,480,"Night")
    from datetime import date,timedelta
    iso=lambda day:(date(2026,11,30)+timedelta(days=day)).isoformat()
    def date_events(day,action):
        return search(first=iso(day),last=iso(day),action=action)
    def eventid(day,action,id):
        return next(r for r in date_events(day,action) if r.get("record")==id)
    moved1=eventid(-7,"Edit shift",old["id"]);moved2=eventid(98,"Edit shift",old["id"])
    assert moved1["id"]==moved2["id"] and not any(r.get("record")==old["id"] for r in date_events(90,"Edit shift"))
    assert eventid(96,"Add shift",night["id"])["id"]==eventid(97,"Add shift",night["id"])["id"]
    assert search(id=moved1["lastUnlock"])[0]["last"]==-1
    print("PASS MHR-007 disjoint move, overnight search and week-zero unlock links",flush=True)

    auditshift=allocation("MH012",84)
    decision("actual",id=auditshift["id"],category="Care worked",minutes=420,start=450,end=870,reason="Checked")
    manager(12);page.locator('[data-edit="'+auditshift["id"]+'"]').click()
    page.locator("#end0").fill("13:30");act(page,"save");expect(page.locator("#drawer")).to_be_hidden()
    events=search(person="MH012",action="Edit shift")
    assert len(events)==2 and len({e["operation"] for e in events})==1
    assert next(e for e in events if e["type"]=="outcome")["changes"]["review"]=={"before":False,"after":True}
    print("PASS MHR-008 shift edit and attendance review in same operation",flush=True)

    manager(12);page.locator('[data-edit="'+auditshift["id"]+'"]').click()
    page.locator("#end0").fill("13:15")
    prev=len(date_events(86,"View day"))
    page.once("dialog",lambda d:d.dismiss());page.locator('thead [data-day="86"]').click()
    expect(page.locator("#end0")).to_have_value("13:15")
    assert len(date_events(86,"View day"))==prev
    attempts=[]
    def lose_receipt(route):
        if route.request.post_data_json.get("view")=="day":
            attempts.append(route.request.post_data_json["operation"])
            route.fetch();route.abort();page.unroute("**/api/view",lose_receipt)
        else:route.continue_()
    page.route("**/api/view",lose_receipt)
    page.once("dialog",lambda d:d.accept());page.locator('thead [data-day="86"]').click()
    expect(page.locator("#drawer")).to_contain_text("Day view")
    page.wait_for_timeout(5500)
    assert attempts and len(date_events(86,"View day"))==prev+1
    act(page,"close")
    def interrupt_tab(route):
        if route.request.post_data_json.get("view")=="checks":
            route.abort();page.unroute("**/api/view",interrupt_tab)
        else: route.continue_()
    before_checks=len(date_events(84,"View checks"))
    page.route("**/api/view",interrupt_tab)
    tab(page,"checks");page.wait_for_timeout(5500)
    assert len(date_events(84,"View checks"))==before_checks+1
    print("PASS MHR-009 declined discard and lost audit receipt, single completed read",flush=True)

    for p in state()["people"][:26]:allocation(p["id"],140)
    manager(20);act(page,"copyWeek");page.locator("#copyTo").fill(iso(147));commit(page)
    copied=search(action="copyWeek",first=iso(147),last=iso(147))
    assert len(copied)==27
    page.goto(base+"/audit");open_audit_filters(page);page.locator('[name=action]').fill("copyWeek")
    page.locator('[name=first]').fill(iso(147));page.locator('[name=last]').fill(iso(147))
    page.locator("#auditFilters button").click();expect(page.locator(".audit-row")).to_have_count(25)
    page.locator("#auditNext").click();expect(page.locator("#auditStatus")).to_contain_text("Page 2")
    detail=page.locator(".audit-row").first;detail.locator("summary").click()
    detail.get_by_role("button",name="Related operation").click()
    expect(page.locator(".audit-row")).to_have_count(25)
    expect(page.locator("#auditContext")).to_contain_text("Operation")
    page.locator("#auditNext").click();expect(page.locator(".audit-row")).to_have_count(2)
    with page.expect_download() as related_download:page.locator("#auditExport").click()
    with open(related_download.value.path(),encoding="utf-8-sig") as f:
        assert [r["id"] for r in csv.DictReader(f)]==[e["id"] for e in copied]
    page.get_by_role("button",name="Back to results").click()
    expect(page.locator("#auditStatus")).to_contain_text("Page 2")
    with page.expect_download() as dl:page.locator("#auditExport").click()
    with open(dl.value.path(),encoding="utf-8-sig") as f:assert [r["id"] for r in csv.DictReader(f)]==[e["id"] for e in copied]
    print("PASS MHR-010 related operation and filtered CSV agree on all 27 IDs",flush=True)
    from review2 import run
    run(page,staff,base,manager,api,state,decision,allocation,payroll,report,publish,act,tab,commit)
    staff.close();page.close()

def preview_checks(browser,file):
    page=browser.new_page(viewport={"width":390,"height":844})
    page.goto(Path(file).resolve().as_uri())
    v=page.frame_locator("iframe");login(v,"rowan.ellis","Rowan-Demo-26")
    expect(v.locator(".personrow")).to_have_count(50)
    v.locator("#jumpWeek").fill("2026-11-30")
    def inject(fail_at):
        page.evaluate("""n=>{
          const original=MarySimulator.fetch.bind(MarySimulator),store=Storage.prototype.setItem;
          window.attempts=0;
          MarySimulator.fetch=async(url,init)=>{
            if(url!='/api/shift') return original(url,init);
            window.requestFixture=JSON.parse(init.body);
            Storage.prototype.setItem=function(k,v) {
              if(++window.attempts===n) throw Error("Injected storage interruption");
              return store.call(this,k,v);
            };
            try{return await original(url,init)}finally{Storage.prototype.setItem=store;MarySimulator.fetch=original}
          }
        }""",fail_at)
    def counts(person):
        return page.evaluate("""p=>{const d=JSON.parse(localStorage.getItem('mary-house-sim-test-1-19'));
          return [d.rota.shifts.filter(s=>s.person===p).length,d.audit.filter(e=>e.action==='Add shift'&&e.outcome==='completed'&&e.people.includes(p)).length]}
        """,person)
    for day,person,fail_at in [(0,"MH001",1),(1,"MH002",2)]:
        v.locator('[data-new="'+person+','+str(day)+'"]').click()
        inject(fail_at)
        v.locator('[data-quick="Early"]').click()
        if fail_at==1:expect(v.locator("#error")).to_contain_text("not been recorded")
        else:expect(v.locator("#drawer")).to_be_hidden()
        payload=page.evaluate("requestFixture")
        assert counts(person)==([0,0] if fail_at==1 else [1,1])
        page.reload();expect(v.locator(".personrow")).to_have_count(50)
        for _ in range(2):
            result=page.evaluate("""async x=>{const r=await MarySimulator.fetch('/api/shift',{body:JSON.stringify(x)});return [r.ok,await r.json()]}""",payload)
            assert result[0],result
        page.reload();expect(v.locator(".personrow")).to_have_count(50);assert counts(person)==[1,1]
    print("PASS MHR-012 first/second storage failure injection, reload and two identical retries on phone preview",flush=True)
    # Reopen the same fictional shift through the manager UI on a phone-sized screen.
    v.locator("#jumpWeek").fill("2026-11-30")
    ref=page.evaluate("""()=>JSON.parse(localStorage.getItem('mary-house-sim-test-1-19')).rota.shifts.find(s=>s.person==='MH001').id""")
    tab(v,"payroll");v.locator("#payPerson").select_option("MH001")
    v.locator(f'[data-actual="{ref}"]').click()
    v.locator("#actStart").fill("10:30");v.locator("#actEnd").fill("14:30")
    set_exceptional_hours(v, "1");v.locator("#extraReason").fill("Fictional workshop credit")
    v.locator("#adjustReason").fill("Fictional delayed start");commit(v)
    tab(v,"rota");v.locator(f'[data-edit="{ref}"]').click();v.locator("[data-sickness]").click()
    v.locator("#sickMode").select_option("left")
    v.locator("#sickTime").fill("12:30")
    for text in ["10:30–12:30","12:30–14:30","1 h exceptional"]:expect(v.locator("#sickPreview")).to_contain_text(text)
    commit(v);page.reload()
    card=v.locator(".shift-card").filter(has=v.locator(f'[data-edit="{ref}"]'))
    card.locator("summary").click()
    expect(card.locator(".card-breakdown")).to_contain_text("Worked 10:30–12:30")
    print("PASS MHR-015 standalone phone preview, partial sickness and retained credit after reload",flush=True)
    tab(v,"rota");act(v,"publish");v.locator("#pubReason").fill("Simulated publication receipt")
    page.evaluate("""()=>{
      const original=MarySimulator.fetch.bind(MarySimulator);
      MarySimulator.fetch=async(url,init)=>{
        if(url!=='/api/decision')return original(url,init);
        const done=await original(url,init);MarySimulator.fetch=original;
        if(!done.ok)return done;
        return {ok:true,status:200,json:async()=>{throw Error('Interrupted simulated response')}};
      };
    }""")
    act(v,"commitDecision")
    expect(v.locator("#decisionError")).to_contain_text("response was lost")
    v.get_by_role("button",name="Retry same save").click()
    expect(v.locator("#toast")).to_contain_text("version")
    assert page.evaluate("""()=>{const d=JSON.parse(localStorage.getItem('mary-house-sim-test-1-19'));return Object.values(d.receipts).filter(r=>r.result.type==='publish').length}""")==1
    print("PASS MHR-027 standalone publish saved once after lost response",flush=True)
    ref=page.evaluate("""()=>JSON.parse(localStorage.getItem('mary-house-sim-test-1-19')).rota.shifts.find(s=>s.person==='MH002').id""")
    v.locator(f'[data-edit="{ref}"]').click();v.locator("#end0").fill("15:00")
    page.evaluate("""()=>{
      const original=MarySimulator.fetch.bind(MarySimulator);
      MarySimulator.fetch=async(url,init)=>{
        if(url!='/api/shift')return original(url,init);
        const done=await original(url,init);MarySimulator.fetch=original;
        if(!done.ok)return done;
        return {ok:true,status:200,json:async()=>{throw Error('Interrupted edit response')}};
      };
    }""")
    act(v,"save");expect(v.locator("#error")).to_contain_text("response was lost")
    v.get_by_role("button",name="Retry same save").click();expect(v.locator("#toast")).to_contain_text("Revision 2")
    page.reload();expect(v.locator(".personrow")).to_have_count(50)
    assert page.evaluate("""id=>{const d=JSON.parse(localStorage.getItem('mary-house-sim-test-1-19'));
      const s=d.rota.shifts.find(s=>s.id===id);
      return [s.rev,s.parts[0][1],d.audit.filter(e=>e.record===id && e.action==='Edit shift' && e.outcome==='completed').length];
    }""",ref)==[2,900,1]
    print("PASS MHR-034 standalone phone editor lost response, recovered revision 2, one audit event after reload",flush=True)
    from review6 import preview_audit
    preview_audit(page,v)
    from review7 import preview_audit as preview_week_operations
    preview_week_operations(page,v)
    from review8 import preview_corrected_sickness
    preview_corrected_sickness(page,v)
    page.close()

def preview_lock_checks(browser,file):
    page=browser.new_page(viewport={"width":390,"height":844})
    page.goto(Path(file).resolve().as_uri())
    v=page.frame_locator("iframe");login(v,"rowan.ellis","Rowan-Demo-26")
    expect(v.locator(".personrow")).to_have_count(50)
    from review9 import preview_lock
    preview_lock(page,v)
    page.close()

def launch_browser(chromium):
    args=json.loads(Path(os.environ["CHROMIUM_ARGS_FILE"]).read_text()) if "CHROMIUM_ARGS_FILE" in os.environ else []
    args=[a for a in args if a not in ("--disable-web-security","--allow-running-insecure-content")]
    return chromium.launch(executable_path=os.environ.get("CHROMIUM_PATH"),args=args)

if __name__=="__main__":
    with sync_playwright() as playwright:
        def browser(): return launch_browser(playwright.chromium)
        def exercise(group,prepare=None):
            with browser() as manager,browser() as staff,disposable_server(prepare) as (base,password):
                server_checks(manager,staff,base,password,group)
        option=sys.argv[1] if len(sys.argv)>1 else None
        if option and option not in ("--review3","--review4","--review5","--review6","--review7","--review8","--review9","--review10","--review11","--review12","--review13","--review14","--review15","--review16","--review17"):
            with browser() as manager:preview_checks(manager,option)
            with browser() as manager:preview_lock_checks(manager,option)
            from review13 import audit_and_filters
            with browser() as manager:audit_and_filters(manager,Path(option).resolve().as_uri())
            from review13 import with_accounts
            from review15 import workflows
            with browser() as manager:with_accounts(manager,Path(option).resolve().as_uri(),None,workflows)
            from review16 import workflows as current_workflows
            with browser() as manager:with_accounts(manager,Path(option).resolve().as_uri(),None,current_workflows)
            from review17 import workflows as next_workflows
            with browser() as manager:with_accounts(manager,Path(option).resolve().as_uri(),None,next_workflows)
        else:
            if option in (None,"--review17"):
                from review13 import with_accounts
                from review17 import workflows,prepare
                with browser() as manager,disposable_server(prepare) as (base,password):
                    with_accounts(manager,base,password,workflows)
            if option in (None,"--review16"):
                from review13 import with_accounts
                from review16 import workflows,prepare
                with browser() as manager,disposable_server(prepare) as (base,password):
                    with_accounts(manager,base,password,workflows)
            if option in (None,"--review15"):
                from review13 import with_accounts
                from review15 import workflows, prepare
                with browser() as manager,disposable_server(prepare) as (base,password):
                    with_accounts(manager,base,password,workflows)
            if option in (None,"--review14"):
                from review14 import prepare
                exercise(14,prepare)
                if option=="--review14":
                    from review13 import audit_and_filters
                    with browser() as manager,disposable_server() as (base,password):
                        audit_and_filters(manager,base,password)
            if option in (None,"--review13"):
                from review13 import prepare, audit_and_filters
                exercise(13,prepare)
                with browser() as manager,disposable_server() as (base,password):
                    audit_and_filters(manager,base,password)
            if option in (None,"--review12"):
                from review12 import prepare
                exercise(12,prepare)
            if option in (None,"--review11"):
                from review11 import prepare
                exercise(11,prepare)
            if option in (None,"--review10"):
                from review10 import prepare
                exercise(10,prepare)
            if option in (None,"--review9"):
                from review9 import prepare
                exercise(9,prepare)
            if option in (None,"--review8"):
                from review8 import prepare
                exercise(8,prepare)
            if option in (None,"--review7"):
                from review7 import prepare
                exercise(7,prepare)
            if option in (None,"--review6"):
                from review6 import prepare
                exercise(6,prepare)
            if option in (None,"--review5"):exercise(5)
            if option in (None,"--review4","--review3"):
                from review4 import prepare
                exercise(4,prepare)
            if option in (None,"--review3"):
                exercise(True)
                from review3 import first_rename
                with browser() as manager,disposable_server() as (base,password):
                    first_rename(manager,base,password,login,act)
            if option is None:
                exercise(False)
                from upgrade import prepare,run
                with browser() as manager,disposable_server(prepare) as (base,password):
                    run(manager,base,password,login,tab,act,commit,check_report)
