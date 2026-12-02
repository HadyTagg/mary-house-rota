"""Prepare an authentic older database and print both versions in the upgraded application."""
from tab_controls import tab_control
import subprocess
import tempfile
from pathlib import Path
from playwright.sync_api import expect

def prepare_source(env,root,commit,fixture):
    with tempfile.TemporaryDirectory(prefix="mh-older-code-") as dest:
        repo=root
        if not (repo/".git").is_dir():
            repo=Path(dest)/"history.git"
            subprocess.run(["git","clone","-q","--bare",root.parent/"Mary_House_Rota_TEST.bundle",repo],check=True)
        archive=subprocess.check_output(["git","-C",repo,"archive",commit])
        subprocess.run(["tar","-xf","-","-C",dest],input=archive,check=True)
        (Path(dest)/"node_modules").symlink_to((root/"node_modules").resolve(),target_is_directory=True)
        subprocess.run(["node","--input-type=module","-e",fixture],cwd=dest,env=env,check=True)

def prepare(env, root):
    fixture="""
import {database} from './db.mjs';
const db=await database();
const decide=async(type,fields)=>db.decision({type,...fields,rev:(await db.read()).ledger.rev},'quinn.manager');
try {
  await decide('payrollWindow',{start:0,length:4});
  for (const day of [0,28]) {
    const shift=await db.save({day,person:'MH001',kind:'Early',parts:[[450,870]]},'quinn.manager');
    await decide('actual',{id:shift.id,category:'Care worked',minutes:240,start:630,end:870,extraPaid:60,extraReason:'Fictional credit',reason:'Delayed start'});
    await decide('booking',{person:'MH001',category:'Annual leave',rows:[{day,shift:shift.id,start:750,end:870}]});
  }
  await decide('close',{start:4,weeks:8});
} finally {await db.close();}
"""
    prepare_source(env,root,"0ff76cdbbdfe36c869bb86cc6c63c54c9c6b280d",fixture)


def run(browser,base,password,login,tab,act,commit,check_report):
    page=browser.new_page(viewport={"width":1440,"height":900})
    page.goto(base);login(page,"rowan.ellis",password);expect(page.locator(".personrow").first).to_be_visible()
    tab(page,"payroll");page.locator("#payPerson").select_option("MH001")
    new={1:5,4:2,6:2}
    check_report(page,new)
    tab_control(page, "handoverChoice").select_option("8/1");expect(page.locator(".period-dates")).to_contain_text("Signed v1")
    old={i:float(value) for i,value in enumerate(page.locator(".payScroll tbody tr").first.locator("td").all_text_contents())}
    check_report(page,old);assert old[1]!=5
    act(page,"unlockPay");page.locator("#unlockReason").fill("Fictional upgrade reconciliation");commit(page)
    check_report(page,new);act(page,"closePay");commit(page)
    expect(page.locator(".period-dates")).to_contain_text("Signed v2");check_report(page,new)
    page.reload();tab(page,"payroll");page.locator("#payPerson").select_option("MH001")
    tab_control(page, "handoverChoice").select_option("8/1");check_report(page,old)
    tab_control(page, "handoverChoice").select_option("8/2");check_report(page,new)
    page.close()
    print("PASS MHR-017 original PostgreSQL upgrade, open handover, unlock, sign and print both versions after reload",flush=True)
