"""Acceptance cases on a fresh PostgreSQL server with independent manager and staff sessions."""
from findings import open_audit_filters, open_audit_record, set_attendee
import csv
import json
from datetime import date,timedelta
from playwright.sync_api import expect

def audit_csv(page,base,action,**filters):
    page.goto(base+"/audit")
    open_audit_filters(page)
    for k,v in {"action":action,**filters}.items():
        field=page.locator('[name="'+k+'"]')
        if k=="outcome":field.select_option(v)
        else:field.fill(v)
    with page.expect_response(lambda r:r.url.endswith("/api/audit")):
        page.locator("#auditFilters button").click()
    rows=page.locator(".audit-row");expect(rows.first).to_be_visible()
    open_audit_record(rows.first);expect(rows.first.locator("pre")).to_contain_text('"id"');detail=json.loads(rows.first.locator("pre").inner_text())
    with page.expect_download() as download:page.locator("#auditExport").click()
    with open(download.value.path(),encoding="utf-8-sig") as file: records=list(csv.DictReader(file))
    assert any(r["id"]==detail["id"] for r in records)
    return records,detail

def run(page,staff,base,manager,api,state,decision,allocation,payroll,report,publish,act,tab,commit):
    iso=lambda d:(date(2026,11,30)+timedelta(days=d)).isoformat()
    people={p["id"]:p for p in state()["people"]}
    def audit(action,**filters):return api("audit",dict(action=action,export=True,**filters))["rows"]
    def archive(role,flag):decision("role",id=role,name=role,archived=flag)
    rn="Registered nurse";sw="Support worker"
    decision("target",day=1,band="Early",counts={rn:1})
    page.goto(base+"/settings");act(page,"manageRoles");page.locator(f'[data-editrole="{rn}"]').click()
    page.locator("#roleStatus").select_option("archived");act(page,"commitDecision")
    expect(page.locator("#drawer h2")).to_have_text("Manage roles")
    records,detail=audit_csv(page,base,"role")
    assert len(records)==1 and detail["changes"]["archived"]=={"before":False,"after":True}
    decision("role",name="Fictional Tutor")
    assert len([e for e in audit("role") if e["verb"]=="created"])==1
    print("PASS MHR-029 first archive and genuine creation, single-role details and CSV",flush=True)

    # Destination role is chosen once for validation and storage.
    nurse=next(p for p in people.values() if p["role"]==rn);n=nurse["id"]
    decision("profile",person=n,name=nurse["name"],role=sw,roleDay=7,sex="Not recorded")
    def gap():
        manager();page.locator('thead [data-day="1"]').click()
        return page.locator(".issue-card").filter(has_text="Registered Nurse").filter(has_text="Early")
    def quick(person,day):
        act(page,"add");page.locator("#quickPerson").select_option(person);page.locator("#quickDay").fill(iso(day))
        return page.locator('[data-quick="Early"]')
    manager();expect(quick(n,1)).to_be_disabled()
    def shift_request(person,day,status):
        return api("shift",dict(person=person,day=day,kind="Early",parts=[[450,870]]),status)
    assert "archived" in shift_request(n,1,422)["error"]
    expect(gap()).to_contain_text("0 of 1")
    archive(rn,False);archive(sw,True);manager();quick(n,1).click();expect(page.locator("#drawer")).to_be_hidden()
    expect(gap()).to_have_count(0)
    saved=next(s for s in state()["shifts"] if s["person"]==n)
    assert state()["ledger"]["shiftRoles"][saved["id"]]==rn
    assert "archived" in api("shift",dict(saved,day=8),422)["error"]
    decision("copyWeek",422,week=0,to=1);archive(sw,False)
    decision("copyWeek",week=0,to=1)
    manager();page.locator(f'[data-edit="{saved["id"]}"]').first.click()
    page.locator("#when").fill(iso(7))
    expect(page.locator("#impact")).to_contain_text("0 of 1")
    act(page,"save");expect(page.locator("#drawer")).to_be_hidden()
    moved=next(s for s in state()["shifts"] if s["id"]==saved["id"])
    assert moved["day"]==7 and state()["ledger"]["shiftRoles"][moved["id"]]==sw
    print("PASS MHR-024 archived effective role blocks allocation, move and copy; eligible Early clears RN gap",flush=True)

    decision("payrollWindow",start=0,length=4)
    def hours_for(person,expected):
        manager();payroll(person);report(expected)
    def linked(s,category,start,end,id=None,**row):
        decision("booking",person=s["person"],id=id,category=category,rows=[dict(day=s["day"],shift=s["id"],start=start,end=end,**row)])
        return next(b["id"] for b in state()["ledger"]["bookings"] if any(r.get("shift")==s["id"] for r in b["rows"]))
    def cell(person,week,day):
        staff.goto(base+"/planner?week="+str(week))
        return staff.locator(".personrow").filter(has_text=people[person]["name"]).locator("td").nth(day%7)
    def dayline(person,day):
        manager(day//7);page.locator(f'thead [data-day="{day}"]').click()
        return page.locator(".dayline").filter(has_text=people[person]["name"])
    def adjust(person,s):
        payroll(person);page.locator(f'[data-actual="{s["id"]}"]').click()

    departures=[]
    for pid,day,route in [("MH030",0,"planner"),("MH031",1,"payroll")]:
        s=allocation(pid,day);departures.append(s)
        decision("actual",id=s["id"],category="Care worked",minutes=300,start=630,end=930,extraPaid=60,extraReason="Independent credit",reason="Late finish")
        manager()
        if route=="planner":
            page.locator(f'[data-edit="{s["id"]}"]').click();page.locator("[data-sickness]").click()
            page.locator("#sickMode").select_option("left")
            page.locator("#sickTime").fill("12:30");preview=page.locator("#sickPreview")
        else:
            adjust(pid,s);page.locator("[data-departure]").click();page.locator("#leftTime").fill("12:30")
            page.locator("#departureReason").fill("Fictional departure");preview=page.locator("#departureImpact")
        for label in ["2 h worked","10:30–12:30","12:30–14:30","1 h exceptional"]:expect(preview).to_contain_text(label)
        commit(page);line=dayline(pid,day);expect(line).to_contain_text("10:30–12:30");expect(line).not_to_contain_text("14:30–15:30")
        manager();publish();sc=cell(pid,0,day);expect(sc).to_contain_text("10:30–12:30");expect(sc).not_to_contain_text("15:30")
    manager();payroll("MH030");act(page,"closePay");commit(page);report({1:5,4:2,9:2})
    page.locator("#payPerson").select_option("MH031");report({1:5,4:2,9:2})
    act(page,"unlockPay");page.locator("#unlockReason").fill("Verify cancellation");commit(page)
    a,b=departures
    bid=next(x["id"] for x in state()["ledger"]["bookings"] if x["person"]==a["person"])
    decision("booking",id=bid,rows=[]);decision("clearSickness",id=b["id"],reason="Fictional correction")
    for s in departures:hours_for(s["person"],{1:6,4:5,9:0})
    linked(a,"Sick leave",750,870,departure=False)
    expect(dayline(a["person"],0)).to_contain_text("14:30–15:30")
    print("PASS MHR-021 both previews, staff issue, signed and printed totals, cancellation and bounded return",flush=True)

    pid="MH032";s=allocation(pid,2)
    decision("actual",id=s["id"],category="Annual leave",minutes=420,reason="Time off")
    manager();page.once("dialog",lambda d:d.accept());quick(pid,2).click();expect(page.locator("#drawer")).to_be_hidden()
    pickup=next(x for x in state()["shifts"] if x["person"]==pid and x["id"]!=s["id"])
    departure=dict(id=s["id"],finish=660,worked=210,leave=210,category="Sick leave",reason="Test")
    msg=decision("departure",422,**departure)["error"];assert s["id"] in msg and pickup["id"] in msg
    assert audit("departure",person=pid)[0]["outcome"]=="blocked"
    hours_for(pid,{4:7,6:7,1:14});decision("withdraw",id=pickup["id"],reason="Resolve clash");decision("departure",**departure)
    hours_for(pid,{4:3.5,9:3.5})
    pid="MH033";s=allocation(pid,3);bid=linked(s,"Annual leave",600,660)
    def workshop(pid,day,start,end,title,context="separate",expected=200):
        result=decision("session",expected,people=[pid],day=day,start=start,end=end,mode="timed",context=context,title=title)
        return result.get("session")
    sid=workshop(pid,3,600,660,"Fictional care workshop");decision("attendance",session=sid,person=pid,attendanceMode="full")
    assert sid in decision("booking",422,id=bid,rows=[])["error"]
    assert audit("booking",person=pid)[0]["outcome"]=="blocked" and any(b["id"]==bid for b in state()["ledger"]["bookings"])
    hours_for(pid,{4:6,5:1,6:1});decision("attendance",session=sid,person=pid,attendanceMode="absent")
    decision("booking",id=bid,rows=[]);hours_for(pid,{4:7,5:0,6:0})
    print("PASS MHR-022 both denied restorations, audit, reloaded reports and successful reconciliation",flush=True)

    pid="MH034";night=allocation(pid,6,1230,480,"Night")
    decision("actual",id=night["id"],category="Care worked",actualDay=7,start=480,end=540,minutes=60,reason="Monday cover")
    for week in [0,1]:manager(week);publish()
    def civil(absent):
        manager();row=page.locator(".personrow").filter(has_text=people[pid]["name"])
        sun=row.locator("td").nth(6);expect(sun).not_to_contain_text("08:00–09:00")
        if absent:expect(sun).to_contain_text(absent)
        manager(1);mon=row.locator("td").first;expect(mon).to_contain_text("08:00–09:00")
        if absent:expect(mon).not_to_contain_text(absent)
        for week in [0,1]:manager(week);publish()
        sc=cell(pid,0,6);expect(sc).not_to_contain_text("08:00–09:00")
        if absent:expect(sc).to_contain_text("Unavailable")
        expect(cell(pid,1,7)).to_contain_text("08:00–09:00");expect(dayline(pid,7)).to_contain_text("08:00–09:00")
        if absent:expect(dayline(pid,6)).not_to_contain_text("08:00–09:00")
    for category in ["Annual leave","Sick leave"]:
        bid=linked(night,category,1320,1380);civil(category)
        linked(night,category,1335,1380,bid);civil(category)
        assert any(e["type"]=="outcome" for e in audit("booking",person=pid,first=iso(7),last=iso(7)))
        decision("booking",id=bid,rows=[]);civil(None)
    hours_for(pid,{4:1,10:1})
    print("PASS MHR-023 Sunday leave and Monday care on both grids; amendments, cancellation, sickness, audit and Sunday payroll",flush=True)

    for idx,ctx in enumerate(["separate","on"]):
        pid=["MH036","MH037"][idx];day=4
        if ctx=="on":allocation(pid,day)
        sid=workshop(pid,day,540,600,"Fictional skills "+ctx,ctx)
        manager();tab(page,"training");page.locator(f'[data-session="{sid}"]').first.click()
        page.locator("[data-editsession]").click();page.locator("#trTitle").fill("Renamed "+ctx);commit(page)
        latest=next(s for s in state()["sessions"] if s["id"]==sid);assert latest["context"]==ctx and latest["title"]=="Renamed "+ctx
        if ctx=="separate":
            manager();expect(quick(pid,day)).to_be_disabled()
            decision("session",**{k:latest[k] for k in ["id","title","day","mode","people","start","end"]},context="auto")
            records,e=audit_csv(page,base,"session",person=pid)
            assert e["changes"]["context"]=={"before":"separate","after":"auto"} and json.loads(records[0]["changes"])["context"]==e["changes"]["context"]
    print("PASS MHR-025 both training titles edited via manager form, rules retained, context change in person search and CSV",flush=True)

    for pid,mode in [("MH038","absent"),("MH039","partial")]:
        day=5;allocation(pid,day);sid=workshop(pid,day,540,600,"Workshop A "+mode,"on")
        workshop(pid,day,540,600,"While pending","on",422)
        decision("attendance",session=sid,person=pid,attendanceMode=mode,**({"attendStart":555,"attendEnd":585} if mode=="partial" else {}))
        intervals=[(540,555),(585,600)] if mode=="partial" else [(540,600)]
        for start,end in intervals:
            other=workshop(pid,day,start,end,"Workshop B "+str(start),"on");assert any(s["id"]==other for s in state()["sessions"])
            decision("attendance",session=other,person=pid,attendanceMode="full")
        if mode=="partial":workshop(pid,day,570,580,"Occupied interval","on",422)
        hours_for(pid,{4:6,5:1,1:7});line=dayline(pid,day)
        expect(line).to_contain_text("07:30–09:00");expect(line).to_contain_text("10:00–14:30")
    print("PASS MHR-026 released intervals rebooked, overlaps rejected, cover and payroll agree after reload",flush=True)

    manager(3)
    def drop_then_retry(after):
        def interrupt(route):
            if after:assert route.fetch().ok
            route.abort()
        page.route("**/api/decision",interrupt,times=1)
        act(page,"commitDecision");expect(page.locator("#decisionError")).to_contain_text("response was lost")
        page.get_by_role("button",name="Retry same save").click();expect(page.locator("#drawer")).to_be_hidden()
    prev=len(state()["ledger"]["publications"])
    act(page,"publish");page.locator("#pubReason").fill("Fictional publication");drop_then_retry(True)
    expect(page.locator("#toast")).to_contain_text("version "+str(prev+1))
    assert len(state()["ledger"]["publications"])==prev+1
    assert len([e for e in audit("publish",first=iso(21),last=iso(21)) if e.get("type")=="publication"])==1
    for after in [True,False]:
        manager(3);tab(page,"training");act(page,"bookTraining")
        title="Lost receipt "+str(after);page.locator("#trTitle").fill(title)
        set_attendee(page,"MH041" if after else "MH042")
        drop_then_retry(after);assert len([s for s in state()["sessions"] if s["title"]==title])==1
    manager(4);act(page,"publish");page.locator("#pubReason").fill("Reload a lost receipt")
    def lose_receipt(route):
        assert route.fetch().ok
        route.abort()
    page.route("**/api/decision",lose_receipt,times=1);act(page,"commitDecision")
    expect(page.locator("#decisionError")).to_contain_text("response was lost")
    page.reload();expect(page.locator("#drawer")).to_contain_text("version "+str(prev+2))
    assert len(state()["ledger"]["publications"])==prev+2
    assert staff.request.post(base+"/api/decision-status",data={"operation":"dummy"}).status==403
    old=state()["ledger"]["rev"];decision("role",name="New fictional role")
    result=api("decision",dict(rev=old,type="publish",week=3,reason="Stale fixture"),409)
    assert "Another manager" in result["error"]
    print("PASS MHR-027 lost committed publish and training responses, unsent request and stale revision",flush=True)

    pid="MH050";oldname=people[pid]["name"];newname="Merrin Example"
    decision("profile",person=pid,name=newname,role=people[pid]["role"],sex="Not recorded")
    page.goto(base+"/accounts");page.locator(".listitem").filter(has_text=newname).get_by_role("button",name="Manage").click()
    page.locator("#enabled").uncheck();page.locator("#settings button.primary").click()
    records,e=audit_csv(page,base,"Account access",person=newname)
    assert len(records)==1 and e["people"]==[pid] and e["names"]==[newname]
    assert audit("Account access",person=pid)[0]["id"]==e["id"]
    created=audit("Account create",person=oldname)[0];assert created["names"]==[oldname] and created["record"]==e["record"]
    print("PASS MHR-028 renamed person and permanent IDs in deactivation details/CSV, creation attribution preserved",flush=True)

def first_rename(browser,base,password,login,act):
    page=browser.new_page()
    page.goto(base);login(page,"rowan.ellis",password)
    expect(page.locator(".personrow").first).to_be_visible()
    page.goto(base+"/settings");act(page,"manageRoles")
    page.locator('[data-editrole="Registered nurse"]').click();page.locator("#roleName").fill("Practice Nurse")
    act(page,"commitDecision");expect(page.locator("#drawer h2")).to_have_text("Manage roles")
    act(page,"newRole");page.locator("#roleName").fill("Fictional Tutor");act(page,"commitDecision")
    expect(page.locator("#drawer h2")).to_have_text("Manage roles")
    rows,detail=audit_csv(page,base,"role")
    assert len(rows)==2 and detail["verb"]=="created"
    assert json.loads(rows[1]["changes"])=={"name":{"before":"Registered Nurse","after":"Practice Nurse"}}
    print("PASS MHR-029 first rename and new role via Settings, two matching CSV events",flush=True)
    page.close()
