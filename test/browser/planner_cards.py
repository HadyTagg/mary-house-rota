"""Fixed-height rota cards, independent controls and public absence indicators."""
from playwright.sync_api import expect, sync_playwright
from findings import disposable_server, launch_browser, tab
from review13 import next_future_week, with_accounts


def check_status_strip(card, expected):
    """Check what fits, the warning, the count and the contents of the disclosure."""
    badges=card.locator(".card-status")
    expect(badges).to_have_count(len(expected))
    layout=card.evaluate("""async card=>{
        await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
        const strip=card.querySelector('rota-card-statuses'), more=card.querySelector('.card-more');
        const note=card.parentElement.querySelector(':scope > .note-indicator');
        const end=note ? note.getBoundingClientRect().left : card.getBoundingClientRect().right;
        const items=Array.from(strip.children).filter(el=>el.matches('.card-status'));
        const visible=items.filter(el=>!el.hasAttribute('data-overflowed'));
        const boxes=[...visible,...(more.hidden ? [] : [more])].map(el=>el.getBoundingClientRect());
        const widths=items.map(el=>el.getBoundingClientRect().width);
        const gap=parseFloat(getComputedStyle(strip).columnGap);
        const available=strip.getBoundingClientRect().width-parseFloat(getComputedStyle(strip).paddingRight);
        // Six badges give only 64 possible subsets. Check the layout against all of them.
        let maximum=0;
        for (let mask=0;mask<(1<<items.length);mask++) {
            const included=items.map((_,i)=>Boolean(mask&(1<<i)));
            if (items.some((el,i)=>el.hasAttribute('data-warning') && !included[i])) continue;
            const count=included.filter(Boolean).length, extra=count<items.length;
            const used=widths.reduce((sum,w,i)=>sum+(included[i] ? w : 0),0)+
                (extra ? parseFloat(getComputedStyle(more).width) : 0)+gap*(count+Number(extra)-1);
            if (used<=available) maximum=Math.max(maximum,count);
        }
        return {
            labels:items.map(el=>el.title),
            omitted:items.filter(el=>!visible.includes(el)).map(el=>el.title),
            warningVisible:items.filter(el=>el.hasAttribute('data-warning')).every(el=>visible.includes(el)),
            maximumShown:visible.length===maximum,
            fits:boxes.every((r,i)=>r.left>=strip.getBoundingClientRect().left-0.1 && r.right<=end+0.1 &&
                (i===0 || boxes[i-1].right<=r.left+0.1)),
            scroll:strip.scrollWidth-strip.clientWidth,
        };
    }""")
    assert layout["labels"]==expected and layout["warningVisible"] and layout["maximumShown"],layout
    assert layout["fits"] and layout["scroll"]<=1,layout
    more=card.locator(".card-more")
    hidden=layout["omitted"]
    if hidden:
        height=card.bounding_box()["height"]
        expect(more).to_have_text("+"+str(len(hidden)))
        expect(more).to_have_attribute("aria-expanded","false")
        more.press("Enter")
        expect(more).to_have_attribute("aria-expanded","true")
        assert more.get_attribute("aria-controls")==card.locator("details[open]").get_attribute("id")
        expect(card.locator(".extra-statuses li:visible")).to_have_text(hidden)
        assert card.bounding_box()["height"]>height
        card.locator("summary").press("Space")
        expect(more).to_have_attribute("aria-expanded","false")
        assert card.bounding_box()["height"]==height
    else:
        expect(more).to_be_hidden()
    return len(hidden)


def run(page, manager, signer, other, reader, staff, navigate, request, decision):
    week = next_future_week()
    day, person = week * 7, "MH001"
    course = "Communication skills for supporting people with complex needs"
    private = "Private attendance reason"
    shift = request(page, "shift", dict(person=person, day=day, kind="Custom", parts=[[480,960]]))
    request(page, "shift", dict(person=person, day=day+3, kind="Night", parts=[[1230,480]]))
    sid = decision("session", title=course, day=day, mode="timed", start=600, end=720,
                   people=[person], context="auto")["session"]
    decision("attendance", session=sid, person=person, attendanceMode="leftSick",
             attendStart=615, attendEnd=660, absenceReason=private)
    decision("booking", person=person, category="Annual leave", rows=[dict(day=day, creditShift=shift["id"], leave=75)])
    decision("booking", person=person, category="Compassionate leave",
             rows=[dict(day=day, shift=shift["id"], start=840, end=960)])
    decision("shiftNote", id=shift["id"], shiftNote="Use the side entrance.")
    decision("booking", person=person, category="Compassionate leave", rows=[dict(day=day+1, leave=120)])
    decision("target", day=day, band="Early", counts={"Registered nurse":2})
    decision("publish", week=week, reason="Check planner cards")
    navigate(page, f"/manager?week={week}")
    navigate(reader, f"/planner?week={week}")
    edit = manager.locator(f'.scroller [data-edit="{shift["id"]}"]')
    shift_card = edit.locator("..")
    statuses=["Compassionate leave · 2h","Annual leave alongside work · 1h15m","Sick leave · 1h",
              "Unpaid absence · 15m","Training affects cover · 45m"]
    expect(shift_card.locator('.shiftline > [data-card-icon="clock"]:first-child')).to_be_visible()
    assert check_status_strip(shift_card,statuses)>0
    # Resize the same card in place, including while the overflow button has focus.
    shift_card.locator("..").evaluate("c=>c.style.width='88px'")
    narrow=check_status_strip(shift_card,statuses)
    more=shift_card.locator(".card-more")
    more.press("Space")
    shift_card.locator("..").evaluate("c=>c.style.width='340px'")
    expect(more).to_be_hidden()
    expect(shift_card.locator("summary")).to_be_focused()
    expect(shift_card.locator(".card-breakdown")).to_be_visible()
    shift_card.locator("summary").press("Enter")
    assert check_status_strip(shift_card,statuses)==0 and narrow>=3
    expect(shift_card.locator('.card-indicators [data-card-icon="clock"]')).to_have_count(0)
    shift_card.locator("..").evaluate("c=>c.style.removeProperty('width')")
    expect(manager.locator(".planner-card.leave-chip")).to_have_count(1)
    expect(manager.locator(".scroller [data-gap]")).to_have_count(0)

    for host, view in [(page, manager), (reader, staff)]:
        cards = view.locator(".scroller .chip")
        mixed = cards.filter(has=view.locator(".card-title",has_text=course))
        expect(mixed).to_have_count(1)
        expect(mixed.locator(".card-symbol[aria-label*='Training']")).to_be_visible()
        if view is staff:
            expect(view.locator(".scroller [aria-label*='Sick'],.scroller [aria-label*='Unpaid']")).to_have_count(0)
            issued_shift=cards.filter(has=view.locator(".card-title",has_text="Custom"))
            expect(issued_shift.get_by_role("img",name="Unavailable",exact=True)).to_be_visible()
            expect(issued_shift.get_by_role("img",name="Training affects cover",exact=True)).to_be_visible()
            expect(issued_shift.locator(".card-measure").filter(has=view.locator('[data-card-icon="unavailable"]'))).to_have_text("3h15m")
            expect(mixed).not_to_contain_text(private)
            issued_shift.locator("..").evaluate("c=>c.style.width='82px'")
            assert check_status_strip(issued_shift,["Training affects cover · 45m","Unavailable · 3h15m"])>0
            expect(issued_shift.locator(".extra-statuses")).not_to_contain_text("Sick")
            expect(issued_shift.locator(".extra-statuses")).not_to_contain_text("Unpaid")
            issued_shift.locator("..").evaluate("c=>c.style.removeProperty('width')")
        for width in (1440,390):
            host.set_viewport_size({"width":width,"height":844})
            for fullscreen in (False,True):
                if fullscreen:
                    view.locator('[data-planner-screen="enter"]').click()
                if view is manager:
                    check_status_strip(shift_card,statuses)
                    expect(view.locator("#drawer")).to_be_hidden()
                    shift_card.locator("..").get_by_role("button",name="View note").click()
                    expect(view.get_by_role("dialog",name="Note")).to_contain_text("Use the side entrance.")
                    view.get_by_role("button",name="Close note").click()
                    expect(shift_card.locator(".card-breakdown")).to_be_hidden()
                else:
                    check_status_strip(issued_shift,["Training affects cover · 45m","Unavailable · 3h15m"])
                    expect(issued_shift).not_to_contain_text(private)
                    expect(issued_shift).not_to_contain_text("Compassionate")
                heights=cards.evaluate_all("cards=>Array.from(new Set(cards.map(c=>c.getBoundingClientRect().height)))")
                assert len(heights)==1, (width,fullscreen,heights)
                overflow=cards.evaluate_all("""cs=>cs.filter(c=>c.scrollWidth>c.clientWidth+1)
                    .map(c=>[c.querySelector('.card-title').textContent,c.scrollWidth,c.clientWidth])""")
                assert not overflow, (width,fullscreen,overflow)
                fold=mixed.locator(".card-breakdown")
                toggle=mixed.locator("summary")
                expect(fold).to_be_hidden()
                toggle.press("Enter")
                expect(fold).to_be_visible()
                expect(fold).to_contain_text(course)
                if mixed.locator(".attendance-breakdown").count():
                    expect(fold.locator(".attendance-segment").filter(has_text="Attended")).to_contain_text("45m")
                else:
                    expect(fold).to_contain_text("45 min")
                assert mixed.bounding_box()["height"]>heights[0]
                assert cards.evaluate_all("cs=>new Set(cs.filter(c=>!c.querySelector('details[open]')).map(c=>c.offsetHeight)).size===1")
                toggle.press("Space")
                expect(fold).to_be_hidden()
                assert mixed.bounding_box()["height"]==heights[0]
                if fullscreen:
                    view.locator('[data-planner-screen="exit"]').click()

    drawer=manager.locator("#drawer")
    tab(manager,"checks")
    manager.locator(".issue-card [data-gap]").first.click()
    expect(drawer.locator("#who")).to_be_visible()
    drawer.get_by_role("button",name="Close panel").click()
    tab(manager,"rota")
    manager.locator(".planner-card [data-booking]").click()
    expect(drawer.get_by_role("heading",name="Amend compassionate leave")).to_be_visible()
    drawer.get_by_role("button",name="Close panel").click()
    manager.get_by_role("button",name="Week planner",exact=True).click()
    manager.locator(f'thead [data-day="{day}"]').click()
    duty=drawer.locator(f'[data-dutyday="{day}"][data-edit="{shift["id"]}"]').locator("..")
    check_status_strip(duty,statuses)
    duty.locator("summary").press("Space")
    expect(duty.locator(".card-breakdown")).to_contain_text("Unpaid absence during training")
    drawer.get_by_role("button",name="Close panel").click()
    edit.click()
    expect(manager.locator("#drawer")).to_be_visible()
    expect(shift_card.locator(".card-breakdown")).to_be_hidden()


if __name__ == "__main__":
    with sync_playwright() as pw, launch_browser(pw.chromium) as browser, disposable_server() as (url, password):
        with_accounts(browser, url, password, run)
