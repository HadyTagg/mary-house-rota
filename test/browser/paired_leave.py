"""Book morning annual leave on a long day with training and a later sick departure."""
from playwright.sync_api import expect, sync_playwright
from findings import commit, disposable_server, launch_browser
from review13 import with_accounts


def run(page, manager, signer, other, reader, staff, navigate, request, decision):
    person = next(p["id"] for p in request(page,"rota")["people"] if p["name"]=="Mina Ashby")
    shift=request(page,"shift",dict(person=person,day=0,kind="Long day",parts=[[450,1260]]))
    sid=decision("session",title="Suctioning",people=[person],day=0,mode="timed",context="auto",start=540,end=720)["session"]
    decision("attendance",session=sid,person=person,attendanceMode="missed",attendStart=570,attendEnd=720)
    decision("booking",person=person,category="Sick leave",absenceReason="Private reason",
             rows=[dict(day=0,shift=shift["id"],start=855,end=1260,departure=True)])
    navigate(page,"/manager?week=0")
    edit=manager.locator(f'.scroller [data-edit="{shift["id"]}"]')
    edit.click()
    drawer=manager.locator("#drawer")
    drawer.get_by_role("button",name="Book leave",exact=True).click()
    expect(drawer).to_contain_text("Long day · 07:30–21:00")
    expect(drawer).to_contain_text("Sick leave already recorded · 14:15–21:00")
    choice=drawer.locator("#leaveChoice0")
    choice.select_option("work")
    expect(drawer.locator("#lh0")).to_be_editable()
    choice.select_option("off")
    start,end=drawer.locator("#ls0"),drawer.locator("#le0")
    expect(start).to_have_value("07:30")
    expect(end).to_have_value("14:15")
    start.fill("14:10")
    end.fill("14:30")
    expect(drawer.locator("#leaveEffect0")).to_contain_text("overlaps sick leave")
    start.fill("08:00")
    end.fill("08:30")
    expect(drawer.locator("#lh0")).to_have_value("0.5")
    commit(manager)
    navigate(page,"/manager?week=0")
    card=edit.locator("..")
    expect(card.locator('.shiftline > [data-card-icon="sun"]:first-child')).to_be_visible()
    card.locator("summary").press("Enter")
    expect(card.locator(".timeline-label")).to_have_text(["Available for cover","Annual leave","Available for cover",
        "Unpaid absence during training","Training attended","Available for cover","Sick leave"])
    expect(card.locator(".timeline-clock")).to_have_text(["07:30–08:00","08:00–08:30","08:30–09:00",
        "09:00–09:30","09:30–12:00","12:00–14:15","14:15–21:00"])
    expect(card.locator(".timeline-duration")).to_have_text(["30m","30m","30m","30m","2h30m","2h15m","6h45m"])
    decision("publish",week=0,reason="Check the staff view")
    navigate(reader,"/planner?week=0")
    public=staff.locator(".published-card").filter(has=staff.locator(".card-title",has_text="Long day"))
    public.locator("summary").press("Enter")
    expect(public.locator(".timeline-label")).to_have_text(["On duty","Unavailable","On duty","Unavailable","Training","On duty","Unavailable"])
    expect(public).not_to_contain_text("Sick")
    expect(public).not_to_contain_text("Annual leave")
    expect(public).not_to_contain_text("Private reason")
    expect(public.locator('.shiftline > [data-card-icon="sun"]:first-child')).to_be_visible()

    # Change the same booking to hours only and verify the morning supplies cover again.
    navigate(page,"/manager?week=0")
    edit.click()
    drawer.get_by_role("button",name="Amend annual leave").click()
    drawer.locator("#leaveChoice0").select_option("work")
    drawer.locator("#lh0").fill("0.5")
    commit(manager)
    card.locator("summary").press("Enter")
    expect(card.locator(".timeline-clock")).to_have_text(["07:30–09:00","09:00–09:30","09:30–12:00","12:00–14:15","14:15–21:00"])
    expect(card.locator(".detail-section").filter(has_text="Leave credit")).to_contain_text("Annual leave alongside work")


if __name__=="__main__":
    with sync_playwright() as pw, launch_browser(pw.chromium) as browser, disposable_server() as (url,password):
        with_accounts(browser,url,password,run)
