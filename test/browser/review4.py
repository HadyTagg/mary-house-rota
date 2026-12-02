"""PostgreSQL acceptance journeys for MHR-030 through MHR-039."""
from tab_controls import tab_control
import json
import re
import subprocess
import tempfile
from pathlib import Path
from playwright.sync_api import expect
from review3 import audit_csv

def prepare(env,root):
    from upgrade import prepare_source
    prepare_source(env,root,"79aa6217d5ca0ddf96a8304cbe8d236318c5b53c","""
import { database } from './db.mjs';
const db=await database();
try {
  await db.decision({type:'contract',rev:(await db.read()).ledger.rev,person:'MH015',week:0,pattern:[600],once:true},'fixture.manager');
  const original=await db.pool.query("SELECT id,event,spans FROM mh_history JOIN mh_history_scope_v2 USING(id) WHERE event->>'action'='contract'");
  if(original.rows.length!==1 || JSON.stringify(original.rows[0].spans)!=='[[0,0]]')throw Error('Historical index fixture mismatch');
  await db.pool.query("CREATE TABLE fixture_original AS SELECT id,event FROM mh_history WHERE event->>'action'='contract'");
} finally {await db.close()}
""")
    subprocess.run(["node","--input-type=module","-e","""
import {database} from './db.mjs';
const db=await database();
try {
  const {rows}=await db.pool.query("SELECT h.event=f.event AS unchanged,s.spans FROM fixture_original f JOIN mh_history h USING(id) JOIN mh_history_scope_v3 s USING(id)");
  if(rows.length!==1 || !rows[0].unchanged || JSON.stringify(rows[0].spans)!=='[[0,6]]') throw Error('Historical event or upgraded date index mismatch');
} finally {await db.close()}
"""],cwd=root,env=env,check=True)

def run(page,staff,base,manager,api,state,decision,allocation,payroll,report,publish,act,tab,commit):
    directory={p["id"]:p for p in state()["people"]}
    def events(action,**scope):return api("audit",dict(action=action,export=True,**scope))["rows"]
    def train(person,day,title,**props):
        decision("session",**dict({"day":day,"mode":"direct","people":[person],"credit":60,"title":title},**props))
        return next(s["id"] for s in state()["sessions"] if s["title"]==title)
    def attendance(person,sid,mode,**props):decision("attendance",person=person,session=sid,attendanceMode=mode,**props)
    def actual(s,start,end,**values):
        decision("actual",id=s["id"],category="Care worked",start=start,end=end,minutes=(end-start)%1440,reason="Fictional correction",**values)
    def day(daynum):
        manager(daynum//7);page.locator(f'thead [data-day="{daynum}"]').click()
    def period_report(person,total,care,training,weekend=None,signed=False):
        manager();payroll(person)
        if signed:tab_control(page, "handoverChoice").select_option("4/1")
        values=list(map(float,page.locator(".payScroll tfoot td").all_text_contents()))
        assert [values[i] for i in (1,4,5)]==[total,care,training],(person,values)
        if weekend is not None:assert values[10]==weekend
        expect(page.locator(".payScroll thead th").last).to_have_text("Exceptional hours")
        assert values[-1]==(1 if person=="MH028" else 0)
        page.evaluate("window.print=()=>window.fixturePrinted=true")
        act(page,"printPay");page.wait_for_function("window.fixturePrinted")
        with tempfile.TemporaryDirectory() as tmp:
            pdf=Path(tmp)/"pay.pdf";page.pdf(path=str(pdf))
            text=subprocess.check_output(["pdftotext","-layout",pdf,"-"],text=True)
            assert "Exceptional" in text
            printed=text.split("Period total",1)[1]
            numbers=re.findall(r"(?<!\S)-?\d+(?:\.\d+)?(?!\S)",printed)
            assert list(map(float,numbers[:len(values)]))==values,(values,printed)
    decision("payrollWindow",start=0,length=4)
    # A booking made before the Sunday extension also exercises existing untimed records.
    for pid,timing in [("MH020",(0,120)),("MH021",(180,300))]:
        s=allocation(pid,6,1200,1380,"Custom");sid=train(pid,7,"Monday course "+pid,credit=120)
        attendance(pid,sid,"full");actual(s,1200,120)
        manager();payroll(pid);expect(page.locator('[data-action="closePay"]')).to_be_disabled()
        expect(page.locator("#pendingTraining")).to_contain_text("start and finish")
        assert "times" in decision("close",422,start=0,weeks=4)["error"]
        manager(1);tab(page,"training")
        page.locator(f'[data-session="{sid}"]').first.click()
        page.locator(f'[data-attend="{sid},{pid}"]').click()
        page.locator("#attMode").select_option("partial")
        for element,value in zip(["attStart","attEnd"],timing):page.locator("#"+element).fill(f"{value//60:02d}:{value%60:02d}")
        commit(page)
        period_report(pid,6 if timing[0]==0 else 8,4 if timing[0]==0 else 6,2)
    print("PASS MHR-030 actual Sunday extension blocks signing, Monday times reconcile or earn separate credit, PDF totals",flush=True)

    for pid,paid in [("MH022",60),("MH023",0)]:
        sid=train(pid,0,"Absent "+pid);attendance(pid,sid,"absent",paid=paid,reason="Approved fictional payment" if paid else "")
        allocation(pid,0);day(0)
        expect(page.locator(".dayline").filter(has_text=directory[pid]["name"])).to_contain_text("07:30–14:30")
        assert state()["ledger"]["attendance"][sid+"-"+pid]["attended"]==0
        period_report(pid,7+paid//60,7,paid//60)
    print("PASS MHR-031 paid absence and unpaid control release the full Early; reloaded open handovers and PDFs",flush=True)

    nurse=next(p for p in directory.values() if p["role"]=="Registered nurse")
    n=allocation(nurse["id"],5,1230,480,"Night");decision("target",day=6,band="Night",counts={"Registered nurse":1})
    for finish in [480,360]:
        actual(n,1230,finish,actualDay=6);day(7)
        expect(page.locator(".dayline").filter(has_text=nurse["name"])).to_contain_text("00:00–"+("08:00" if finish==480 else "06:00"))
        cards=page.locator(".issue-card").filter(has_text="Registered Nurse").filter(has_text="Night")
        expect(cards.filter(has_text="00:00–08:00")).to_have_count(0)
        expect(cards.filter(has_text="06:00–08:00")).to_have_count(int(finish==360))
        manager();publish();manager(1);publish()
        pubs=state()["ledger"]["publications"][-2:]
        for issue in pubs:
            gaps=[g for g in issue["gaps"] if g.get("shiftDay",g["day"])==6 and g["band"]=="Night"]
            assert [(g["day"],g["start"],g["end"]) for g in gaps]==([] if finish==480 else [(7,360,480)])
    print("PASS MHR-032 both weeks and Monday Day view agree; shortened RN cover leaves only 06:00–08:00",flush=True)

    custom=allocation("MH024",4,480,720,"Custom")
    for start,end,premium in [(900,1140,4),(780,960,2),(480,720,0),(900,1140,4)]:
        actual(custom,start,end);period_report("MH024",(end-start)/60,(end-start)/60,0,premium)
    print("PASS MHR-033 Friday 4-hour premium, crossing and reverse correction in open handover and PDFs",flush=True)

    # Signed-in manager B opens an independent stale copy before manager A's changes.
    from findings import launch_browser, login
    pid="MH025";edit=allocation(pid,1)
    response=api("accounts",dict(action="create",username="fixture.ash",access="Manager",person="MH048"))
    with launch_browser(page.context.browser.browser_type) as second_browser:
        other=second_browser.new_page();other.goto(base);login(other,"fixture.ash",response["temporaryPassword"])
        expect(other.locator("h1")).to_have_text("Set your password")
        other.locator("#password").fill("Second-Fixture-317");other.locator("#loginForm button").click()
        expect(other.locator(".personrow").first).to_be_visible()
        other.goto(base+"/manager?week=0");other.locator(f'[data-edit="{edit["id"]}"]').click();other.locator("#end0").fill("15:45")
        for after,finish,rev in [(True,"15:00",2),(False,"15:15",3)]:
            manager();page.locator(f'[data-edit="{edit["id"]}"]').click();page.locator("#end0").fill(finish)
            def lose(route):
                if after:assert route.fetch().ok
                route.abort()
            page.route("**/api/shift",lose,times=1);act(page,"save")
            expect(page.locator("#error")).to_contain_text("response was lost")
            page.get_by_role("button",name="Retry same save").click()
            expect(page.locator("#drawer")).to_be_hidden();expect(page.locator("#toast")).to_contain_text("Revision "+str(rev))
            assert next(s["rev"] for s in state()["shifts"] if s["id"]==edit["id"])==rev
        act(other,"save");expect(other.locator("#error")).to_contain_text("another session");other.close()
    assert next(s["parts"] for s in state()["shifts"] if s["id"]==edit["id"])==[[450,915]]
    assert len(events("Edit shift",person=pid,outcome="completed"))==2
    assert len(events("Edit shift",person=pid,outcome="blocked"))==1
    print("PASS MHR-034 lost edit response, unsent edit, exact revisions and audit counts; second manager's stale save blocked",flush=True)

    pid="MH026";sid=train(pid,2,"Original workshop",mode="timed",start=540,end=600,context="separate")
    attendance(pid,sid,"full",paid=90,reason="Fictional allowance");manager();publish()
    original=state()["ledger"]["publications"][-1]
    def staff_title(title):
        staff.goto(base+"/planner?week=0")
        expect(staff.locator(".personrow").filter(has_text=directory[pid]["name"]).locator("td").nth(2)).to_contain_text(title)
    staff_title("Original workshop");manager();tab(page,"training");page.locator(f'[data-session="{sid}"]').first.click()
    page.locator("[data-editsession]").click();page.locator("#trTitle").fill("Corrected workshop");commit(page)
    manager();expect(page.locator(".personrow").filter(has_text=directory[pid]["name"])).to_contain_text("Corrected workshop")
    staff_title("Original workshop");publish();staff_title("Corrected workshop")
    train(pid,3,"Moved workshop",id=sid,mode="timed",start=540,end=600,context="separate")
    attendance(pid,sid,"full",keepDate=True,paid=90,reason="Fictional allowance");manager();publish();staff_title("Corrected workshop")
    assert original in state()["ledger"]["publications"]
    r=state()["ledger"]["attendance"][sid+"-"+pid]
    assert [r["day"],r["event"]["title"],r["event"]["context"],r["paid"],r["attended"],len(r["history"])]==[2,"Corrected workshop","separate",90,60,1]
    print("PASS MHR-035 title-only edit and original-date move, manager and staff issues, history and approved payment",flush=True)

    pid="MH027";night=allocation(pid,34,1230,480,"Night")
    decision("close",start=5,weeks=9);signed=state()["ledger"]["closed"];before=state()
    result=decision("booking",422,person=pid,category="Sick leave",rows=[dict(day=34,shift=night["id"],start=240,end=480)],notes="Private test note")
    assert "lock" in result["error"].lower()
    assert before==state() and state()["ledger"]["closed"]==signed
    mon="2027-01-04";tue="2027-01-05"
    rows,e=audit_csv(page,base,"booking",person=pid,first=mon,last=mon,q=night["id"])
    assert len(rows)==1 and e["record"]==night["id"] and e["spans"]==[[35,35]] and e["explanation"]=="Payroll locked" and e["outcome"]=="blocked"
    assert json.loads(rows[0]["spans"])==e["spans"] and "Private test note" not in str(rows)+str(e)
    assert not events("booking",person=pid,first=tue,last=tue)
    print("PASS MHR-036 locked Monday sickness indexed by person, Monday and Night reference; Tuesday excluded, signed records intact",flush=True)

    decision("contract",person="MH016",week=0,once=True,pattern=[600])
    for pid in ["MH015","MH016"]:
        expected_id=None
        for date in ["2026-11-30","2026-12-01","2026-12-06"]:
            rows,e=audit_csv(page,base,"contract",person=pid,first=date,last=date)
            assert len(rows)==1 and [e["first"],e["last"],e["spans"]]==[0,6,[[0,6]]]
            expected_id=expected_id or e["id"]
            assert rows[0]["id"]==e["id"]==expected_id and rows[0]["last"]=="6" and json.loads(rows[0]["spans"])==[[0,6]]
        assert not events("contract",person=pid,first="2026-12-07",last="2026-12-07")
    print("PASS MHR-037 new and reviewed-version overrides across all date boundaries, matching IDs, details and CSV",flush=True)

    pid="MH028";s=allocation(pid,0)
    for reason in ["PRIVATE-A-415","PRIVATE-B-416"]:
        actual(s,450,870,extraPaid=60,extraReason=reason)
    rows,e=audit_csv(page,base,"actual",person=pid,q=s["id"])
    assert e["changes"]=={"extraReason":{"changed":True}} and e["type"]=="outcome" and e["record"]==s["id"]
    assert json.loads(rows[0]["changes"])==e["changes"] and "PRIVATE-" not in str(rows)+str(e)
    period_report(pid,8,7,0)
    print("PASS MHR-038 exceptional reason-only change searchable and redacted, 1 h credit in PDF",flush=True)

    for pid in ["MH006","MH007"]:
        decision("profile",person=pid,name="Morgan Test",role=directory[pid]["role"],sex="Not recorded")
        s=allocation(pid,3);api("shift",dict(s,parts=[[450,900]]))
    rows,e=audit_csv(page,base,"Edit shift",person="Morgan Test")
    assert len(rows)==2 and {tuple(json.loads(r["people"])) for r in rows}=={("MH006",),("MH007",)}
    for row in rows:
        detail=api("audit",{"id":row["id"]})["rows"][0]
        assert json.loads(row["people"])==detail["people"] and json.loads(row["names"])==detail["names"]==["Morgan Test"]
    sid=train("MH006",1,'Group, "practice"',people=["MH006","MH007"],mode="timed",start=540,end=600)
    for pid in ["MH006","MH007"]:attendance(pid,sid,"absent")
    rows,e=audit_csv(page,base,"session",q=sid)
    group=next(r for r in rows if r["type"]=="session")
    assert set(json.loads(group["people"]))=={"MH006","MH007"} and json.loads(group["changes"])["title"]["after"]=='Group, "practice"'
    rows,e=audit_csv(page,base,"Audit coverage began")
    assert len(rows)==1 and rows[0]["people"]=="" and "people" not in e
    assert staff.request.post(base+"/api/audit",data={"export":True}).status==403
    print("PASS MHR-039 same-name profiles, group, escaped title and older row without IDs in CSV; staff export denied",flush=True)

    manager();payroll("MH020");act(page,"closePay");commit(page)
    for pid,total,care,training,weekend in [("MH020",6,4,2,4),("MH021",8,6,2,6),("MH022",8,7,1,0),
        ("MH023",7,7,0,0),("MH024",4,4,0,4),("MH028",8,7,0,0)]:
        period_report(pid,total,care,training,weekend,True)
    print("PASS MHR-030/031/033/038 signed period reloaded and printed, all six individual totals match the PDF",flush=True)
