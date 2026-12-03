"""MHR-159. A course retained from the original PostgreSQL session tables."""
from tab_controls import tab_control
import sys
from pathlib import Path
from playwright.sync_api import expect, sync_playwright
from findings import act, commit, disposable_server, launch_browser, tab
from handover_pdf import assert_pdf_week, prepare_print, printed
from review13 import iso, with_accounts
from review15 import audit_events
from upgrade import prepare_source

a,b="MH001","MH002"
course_id="TR-unclassified"
old_course=dict(id=course_id,title="Retained teaching",people=[a,b],day=2,start=540,end=600,credit=60)


def prior_database(env,root):
    prepare_source(env,root,"bc42f29f7c851f20836b90cffb0874dfc945b115","""
import {database} from './db.mjs';
import {demoRota} from './seed.mjs';
const a='MH001',b='MH002',id='TR-unclassified';
const db=await database(()=>{
  const d=demoRota();
  d.sessions.push({id,title:'Retained teaching',people:[a,b],day:2,start:540,end:600,credit:60});
  return d;
});
const dec=async (type,fields)=>db.decision({type,...fields,rev:(await db.read()).ledger.rev},'rowan.ellis');
try {
  await dec('payrollWindow',{start:0,length:4});
  for(const person of [a,b]){
    await dec('attendance',{session:id,person,attendanceMode:'absent',...(person===b?{paid:30,reason:'Authorised training payment'}:{})});
    await db.save({kind:'Early',parts:[[450,870]],day:2,person},'rowan.ellis');
  }
  await dec('attendance',{session:id,person:a,attendanceMode:'full'});
  await dec('close',{start:0,weeks:4});
} finally {await db.close();}
""")


def run(page,v,second,other,reader,staff,navigate,request,decision):
    state=lambda:request(page,"rota")
    phone=page.url.startswith('file:')
    if phone:
        # Load equivalent open historical data into this isolated preview. Its
        # session and attendance lack the optional work-context field.
        page.evaluate("""({course,a,b})=>{
          const key='mary-house-sim-test-1-19', store=JSON.parse(localStorage.getItem(key));
          store.rota.sessions.push(course);
          for(const person of [a,b]){
            store.rota.shifts.push({id:'legacy-duty-'+person,person,kind:'Early',day:2,parts:[[450,870]],credit:420,status:'Confirmed',rev:1,reason:''});
            store.rota.ledger.attendance[course.id+'-'+person]={day:2,event:course,attended:person===a?60:0,paid:person===a?60:30,
              fullAttendance:person===a,review:false,reason:person===a?'':'Authorised training payment',actor:'rowan.ellis'};
          }
          localStorage.setItem(key,JSON.stringify(store));
        }""",{"course":old_course,"a":a,"b":b})
        decision("payrollWindow",start=0,length=4)
    def manager():
        navigate(page,"/manager?week=0")
        expect(v.locator(".personrow").first).to_be_visible()
    def pay(person,version=None):
        manager()
        tab(v,"payroll")
        v.locator("#payPerson").select_option(person)
        if version: tab_control(v, "handoverChoice").select_option(version)
    def pdf(person,care,training,version=None):
        pay(person,version)
        prepare_print(v)
        act(v,"printPay")
        assert_pdf_week(printed(page,v),0,{1:care+training,4:care,5:training})
    def course():
        manager()
        tab(v,"training")
        v.locator(f'[data-session="{course_id}"]').first.click()
    def sign():
        pay(a)
        act(v,"closePay")
        commit(v)
    def attend(person):
        course()
        v.locator(f'[data-attend="{course_id},{person}"]').click()
    old=None
    if not phone:
        old=state()["ledger"]["closed"]
        pdf(a,7,1,"4/1")
        act(v,"unlockPay")
        v.locator("#unlockReason").fill("Reconcile the retained training attendance")
        commit(v)
    # Switching a supported historical course from absence to presence must
    # enforce the same reservation as allocating the care shift would enforce.
    attend(b)
    v.locator("#attMode").select_option("full")
    if "--before" in sys.argv: v.locator("#override").fill("")
    act(v,"commitDecision")
    if "--before" in sys.argv:
        expect(v.locator("#drawer")).to_be_hidden()
        sign()
        pdf(b,7,1,"4/1" if phone else "4/2")
        print("Reproduced MHR-159: the saved full attendance and signed PDF contain 7 care + 1 training = 8 on a seven-hour Early.",flush=True)
        return
    expect(v.locator("#decisionError")).to_contain_text("overlaps")
    pay(a)
    expect(v.locator("#main")).to_contain_text("Reconcile training attendance")
    blocked=decision("close",422,start=0,weeks=4,**({"resignVersion":1} if old else {}))
    assert "overlapping attendance" in blocked["error"]
    # Attendance was genuine for A. Record the actual finish of their separate
    # care duty at 09:00, exactly where the training begins.
    pay(a)
    duty=next(s["id"] for s in state()["shifts"] if s["person"]==a)
    v.locator(f'[data-actual="{duty}"]').click()
    v.locator("#actStart").fill("07:30")
    v.locator("#actEnd").fill("09:00")
    v.locator("#adjustReason").fill("Worked up to training")
    commit(v)
    pdf(a,1.5,1)
    pdf(b,7,0.5)
    manager()
    act(v,"publish")
    v.locator("#pubReason").fill("Publish factual care and attendance")
    commit(v)
    names={p["id"]:p["name"] for p in state()["people"]}
    navigate(reader,"/planner?week=0")
    cell=staff.locator(".personrow").filter(has_text=names[a]).locator("td").nth(2)
    expect(cell).to_contain_text("07:30–09:00")
    expect(cell).to_contain_text("09:00–10:00")
    expect(staff.locator(".personrow").filter(has_text=names[b]).locator("td").nth(2)).not_to_contain_text("Attended")
    sign()
    version="4/2" if old else "4/1"
    pdf(a,1.5,1,version)
    pdf(b,7,0.5,version)
    if old:
        pdf(a,7,1,"4/1")
        assert old in state()["ledger"]["periods"]
    audit_events(page,v,navigate,request,"attendance",b,"blocked","rowan.ellis",course_id,first=iso(2),last=iso(2))
    print("PASS MHR-159 retained course/rejected attendance and signature; genuine care 1.5 + 1 training, or 7 care + authorised 0.5 absent training. Staff issue and audit CSV agree.",flush=True)


if __name__=="__main__":
    with sync_playwright() as p,launch_browser(p.chromium) as br:
        if sys.argv[1]=="--postgres":
            with disposable_server(prior_database) as (url,password):
                with_accounts(br,url,password,run)
        else:
            with_accounts(br,Path(sys.argv[1]).resolve().as_uri(),None,run)
