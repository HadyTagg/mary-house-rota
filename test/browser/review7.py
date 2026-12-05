"""Civil dates, payroll corrections, retained training and rejected operations on disposable records."""
from findings import open_audit_filters, open_audit_record
from tab_controls import tab_control
import csv
import json
from datetime import date, timedelta
from playwright.sync_api import expect
from findings import set_exceptional_hours
from review3 import audit_csv
from upgrade import prepare_source


def prepare(env,root):
    """Issue both weeks with the reviewed application before opening its database in the new build."""
    prepare_source(env,root,"beb66e13da8353e41fb177607e1e328d048172bd","""
import {database} from './db.mjs';
const db=await database();
try {
  const person="MH048", day=300;
  const s=await db.save({person,day,kind:"Split",parts:[[1230,1410],[60,480]]},"fixture.manager");
  const decision=async(type,fields)=>db.decision({type,...fields,rev:(await db.read()).ledger.rev},"fixture.manager");
  await decision("booking",{person,category:"Sick leave",rows:[{shift:s.id,day,start:180,end:240}]});
  for (const week of [42,43]) await decision("publish",{week,reason:"Fictional previous issue"});
} finally {await db.close();}
""")


def iso(day):
    return (date(2026,11,30) + timedelta(days=day)).isoformat()


def audit_cases(api, decision, details, attempt=None):
    source=api("shift",dict(person="MH041",day=14,kind="Early",parts=[[450,870]]))
    night=api("shift",dict(person="MH040",day=27,kind="Night",parts=[[1230,480]]))
    decision("close",start=4,weeks=8)
    before=api("rota")
    for action,fields in [("withdraw",dict(id=night["id"],reason="Fictional withdrawal")),
                          ("copyWeek",dict(week=2,to=4))]:
        if attempt:
            attempt(action,fields)
        else:
            assert "lock" in decision(action,422,**fields)["error"].lower()
        assert api("rota")==before
    for action, item, person, days in [("withdraw",night,"MH040",[27,28]),("copyWeek",source,"MH041",[14,28])]:
        found=[]
        for day in days:
            filters=dict(q=item["id"],person=person,first=iso(day),last=iso(day))
            rows,event=details(action,filters)
            found.append(event["id"])
            assert event["outcome"]=="blocked" and event["actor"]["username"]=="rowan.ellis"
            assert event["explanation"]=="Payroll locked" and person in event["people"]
            assert rows[0]["id"]==event["id"] and json.loads(rows[0]["spans"])==event["spans"]
            if action=="withdraw":
                assert event["record"]==item["id"] and event["spans"]==[[27,28]]
            else:
                assert item["id"] in event["scope"]["shifts"] and event["spans"]==[[14,14],[28,28]]
        assert found[0]==found[1]
        assert not api("audit",dict(action=action,person=person,first=iso(21),last=iso(21),outcome="blocked"))["rows"]


def run(page,staff,base,manager,api,state,decision,allocation,payroll,report,publish,act,tab,commit):
    names={p["id"]:p["name"] for p in state()["people"]}
    def split(person,day=6,finish=1410):
        return api("shift",dict(person=person,day=day,kind="Split",parts=[[1230,finish],[60,480]],secondDayOffset=1))
    def row(view,person):
        return view.locator(".personrow").filter(has_text=names[person])
    def cells(person,day):
        manager(day//7)
        staff.goto(base+"/planner?week="+str(day//7))
        return [row(view,person).locator("td").nth(day%7) for view in (page,staff)]
    def dayline(person,day):
        manager(day//7)
        page.locator(f'thead [data-day="{day}"]').click()
        return page.locator(".dayline").filter(has_text=names[person])
    def issue(week):
        manager(week);publish()
    def adjust(s):
        manager(s["day"]//7);payroll(s["person"])
        page.locator(f'[data-actual="{s["id"]}"]').click()
    def pay(person,expected,signed=False):
        manager();payroll(person)
        if signed:tab_control(page, "handoverChoice").select_option("4/1")
        report(expected)
    previous=state()["ledger"]["publications"]
    assert len(previous)==2 and all(p["intervalsVersion"]==7 for p in previous)
    _,sunday=cells("MH048",300);expect(sunday).to_contain_text("20:30–23:30 / 01:00–03:00 / 04:00–08:00")
    _,monday=cells("MH048",301);expect(monday).not_to_contain_text("01:00–03:00")
    issue(42);issue(43)
    _,monday=cells("MH048",301);expect(monday).to_contain_text("01:00–03:00 / 04:00–08:00")
    assert state()["ledger"]["publications"][:2]==previous

    decision("payrollWindow",start=0,length=4)
    partial=split("MH010");split("MH011",finish=0)
    corrected=split("MH012",5)
    issue(0);issue(1)
    history=state()["ledger"]["publications"]
    manager();page.locator(f'[data-edit="{partial["id"]}"]').first.click()
    page.locator("[data-sickness]").click();page.locator("#sickMode").select_option("part")
    page.locator("#sickTime").fill("03:00");page.locator("#sickEnd").fill("04:00");commit(page)
    adjust(corrected);page.locator("#actualDay").select_option("6");page.locator("#actualSecondDay").select_option("1")
    page.locator("#adjustReason").fill("Both actual intervals began a day later");commit(page)
    _,old_staff=cells("MH010",7);expect(old_staff).to_contain_text("01:00–08:00")
    issue(0);issue(1)
    assert state()["ledger"]["publications"][:len(history)]==history
    for person,day,work in [("MH010",6,"20:30–23:30"),("MH010",7,"01:00–03:00 / 04:00–08:00"),
                           ("MH011",6,"20:30–00:00"),("MH011",7,"01:00–08:00"),
                           ("MH012",6,"20:30–23:30"),("MH012",7,"01:00–08:00")]:
        mgr,reader=cells(person,day)
        for cell in (mgr,reader):
            expect(cell).to_contain_text(work)
            expect(cell).not_to_contain_text("01:00" if day==6 else "20:30")
        if person=="MH010" and day==7:
            expect(mgr).to_contain_text("Sick leave");expect(mgr).to_contain_text("03:00–04:00")
            expect(reader).to_contain_text("Unavailable");expect(reader).not_to_contain_text("Sick")
        expect(dayline(person,day)).to_contain_text(work)
    for day in [5,6,7]:
        rows,event=audit_csv(page,base,"actual",person="MH012",q=corrected["id"],first=iso(day),last=iso(day))
        assert event["spans"]==[[5,7]] and rows[0]["id"]==event["id"]
    print("PASS MHR-053/057 civil dates, absence privacy, midnight boundary, retained issues, corrected Saturday Split, audit detail/CSV",flush=True)

    restricted="MH013";s=split(restricted)
    agreement=dict(person=restricted,to=6,days=list(range(7)),kinds=["Early"],start=None,end=None,
                   limit=None,maxShifts=None,notes="",firm=True,**{"from":6})
    issue(0);issue(1);frozen=state()["ledger"]["publications"]
    decision("agreement",**agreement)
    for w in [0,1]:
        manager(w);act(page,"publish")
        expect(page.locator("#drawer")).to_contain_text("Firm restriction")
        expect(page.locator("#drawer")).to_contain_text(names[restricted])
        expect(page.locator("#drawer")).to_contain_text("20:30–23:30")
        act(page,"commitDecision");expect(page.locator("#decisionError")).to_contain_text("Firm restriction")
    assert frozen==state()["ledger"]["publications"]
    aid=state()["ledger"]["agreements"][0]["id"]
    agreement.update(id=aid,firm=False)
    decision("agreement",**agreement)
    for w in [0,1]:
        manager(w);act(page,"publish");expect(page.locator("#drawer")).to_contain_text("Preference");commit(page)
        assert state()["ledger"]["publications"][-1]["warnings"][0]["firm"] is False
    # Start after the retained Monday duty. The next Sunday move and copy are still covered.
    agreement.update({"from":8,"to":20,"kinds":["Split"],"firm":True})
    decision("agreement",**agreement)
    for finish in [1410,30]:
        spec=dict(person=restricted,day=13,kind="Split",parts=[[1230,finish],[60,480]])
        assert "Night" in api("shift",spec,422)["error"]
        assert "Night" in api("shift",dict(s,day=13,parts=spec["parts"]),422)["error"]
    assert "Night" in decision("copyWeek",422,week=0,to=1)["error"]
    api("shift",dict(person=restricted,day=8,kind="Split",parts=[[480,600],[780,900]]))
    print("PASS MHR-054/055 firm Night allocation, move, copy, both issue dialogs, unchanged issues, advisory republication and same-day control",flush=True)

    figures={"MH010":{1:10,4:9,9:1},"MH012":{1:10,4:10},"MH020":{1:5,4:2,9:2,11:1},"MH021":{1:4,4:2,9:2,11:0},
             "MH030":{1:1,4:0,5:1}}
    for pid,old,new in [("MH020",0,1),("MH021",1,0)]:
        sh=allocation(pid,3)
        decision("actual",id=sh["id"],category="Care worked",start=630,end=870,minutes=240,extraPaid=old*60,
                 extraReason="Private original reason" if old else "",reason="Private work correction")
        for extra,why in [(old,"Initial sickness"),(new,"Allowance review")]:
            adjust(sh);page.locator("#category").select_option("Sick leave");set_exceptional_hours(page, str(extra))
            page.locator("#extraReason").fill("Private allowance reason" if extra else "")
            page.locator("#adjustReason").fill(why);commit(page)
        adjust(sh);page.locator("[data-departure]").click()
        page.locator("#leftTime").fill("12:30");page.locator("#leaveCat").select_option("Sick leave")
        page.locator("#departureReason").fill("Private departure reason")
        if new:expect(page.locator("#departureImpact")).to_contain_text("1 h exceptional")
        commit(page)
        expect(dayline(pid,3)).to_contain_text("10:30–12:30")
        record=next(a for a in state()["ledger"]["actuals"] if a["id"]==sh["id"])
        assert record["intervals"]==[[3*1440+630,3*1440+750]] and record.get("extraReason","")==("Private allowance reason" if new else "")
        adjustments,_=audit_csv(page,base,"actual",q=sh["id"],person=pid)
        departures,event=audit_csv(page,base,"departure",q=sh["id"],person=pid)
        assert int(event["id"])>int(adjustments[0]["id"]) and "extraPaid" not in event["changes"]
        assert "Private " not in str(departures+adjustments) and json.loads(adjustments[0]["changes"])["extraPaid"]=={"before":old*60,"after":new*60}

    session=dict(title="Fictional lifting workshop",day=0,mode="timed",context="separate",start=540,end=600,people=["MH030","MH031"])
    decision("session",**session);sid=state()["sessions"][0]["id"]
    decision("attendance",person="MH030",session=sid,attendanceMode="full")
    decision("session",**dict(session,id=sid,day=7,people=["MH031"]))
    issue(0);expect(cells("MH030",0)[1]).to_contain_text("Attended")
    manager();tab(page,"staff");page.locator('[data-archiveperson="MH030"]').click();commit(page)
    for w in [0,1,2]:issue(w)
    for cell in cells("MH030",0):
        expect(cell).to_contain_text("Attended");expect(cell).to_contain_text("09:00–10:00")
    for w in [1,2]:
        manager(w);staff.goto(base+"/planner?week="+str(w))
        for view in [page,staff]:expect(row(view,"MH030")).to_have_count(0)
    assert state()["sessions"][0]["people"]==["MH031"]
    # Reconfirm the retained attendance after the session amendment before signing.
    decision("attendance",person="MH030",session=sid,attendanceMode="full",keepDate=True)
    decision("attendance",person="MH031",session=sid,attendanceMode="absent")
    for person,values in figures.items():pay(person,values)
    def attempt(action,fields):
        if action=="withdraw":
            manager(3);page.locator(f'[data-edit="{fields["id"]}"]').first.click()
            expect(page.locator("#drawer")).to_contain_text("locked",ignore_case=True)
            expect(page.locator("[data-withdraw]")).to_have_count(0)
            assert "lock" in decision(action,422,**fields)["error"].lower()
        else:
            manager(2);act(page,"copyWeek");page.locator("#copyTo").fill(iso(28))
            act(page,"commitDecision");expect(page.locator("#decisionError")).to_contain_text("locked",ignore_case=True)
    audit_cases(api,decision,lambda action,filters:audit_csv(page,base,action,**filters),attempt)
    manager();payroll("MH010");act(page,"closePay");commit(page)
    for person,values in figures.items():
        pay(person,values,True)
        if person in ("MH010","MH012","MH030"):
            assert [float(tr.locator("td").nth(1).inner_text()) for tr in page.locator(".payScroll tbody tr").all()]==[values[1],0,0,0]
    print("PASS MHR-056/058 reloaded allowances, departure audit, archived attendance, week attribution, signed individual PDFs",flush=True)
    print("PASS MHR-059 locked withdrawal and copy, unchanged rota and signed version, disjoint date filters and downloaded CSV IDs",flush=True)


def preview_audit(page,view):
    def api(route,payload=None,expected=200):
        status,result=page.evaluate("""async ([route, body]) => {
          const r=await MarySimulator.fetch('/api/'+route, body ? {body:JSON.stringify(body)} : {});
          return [r.status,await r.json()];
        }""",[route,payload])
        assert status==expected,result
        return result

    def decision(kind,expected=200,**fields):
        return api("decision",dict(type=kind,rev=api("rota")["ledger"]["rev"],**fields),expected)

    def details(action,filters):
        page.reload()
        page.evaluate("MarySimulator.navigate('/audit')")
        open_audit_filters(view)
        for field,value in dict(action=action,**filters).items():
            view.locator('[name="'+field+'"]').fill(value)
        view.locator("#auditFilters button").click()
        row=view.locator(".audit-row").filter(has_text="blocked").first
        open_audit_record(row)
        expect(row.locator("pre")).to_contain_text(filters["q"])
        event=json.loads(row.locator("pre").inner_text())
        with page.expect_download() as download:
            view.locator("#auditExport").click()
        with open(download.value.path(),encoding="utf-8-sig") as file:
            return list(csv.DictReader(file)),event
    audit_cases(api,decision,details)
    print("PASS MHR-059 standalone phone preview, both rejections, date and person filters, detail and downloaded CSV",flush=True)
