"""Planner refresh, week selection and audit controls after failed requests."""
from findings import open_audit_filters
from playwright.sync_api import expect, sync_playwright

from findings import act, disposable_server, launch_browser
from review13 import iso, with_accounts


def run(page, manager, signer, other, reader, staff, navigate, request, decision):
    navigate(page, "/manager?week=0")
    act(manager, "add")
    expect(manager.locator("#quickHint")).to_contain_text("Choose a staff member")
    expect(manager.locator('[data-action="quickAgency"]')).to_be_enabled()
    manager.locator("#quickPerson").select_option("MH001")
    manager.locator("#quickDay").fill("")
    expect(manager.locator('[data-action="quickDetails"]')).to_be_disabled()
    expect(manager.locator('[data-action="quickAgency"]')).to_be_disabled()
    expect(manager.locator("[data-quick]")).to_have_count(0)
    manager.locator("#quickDay").fill(iso(7))
    expect(manager.locator("#drawer .eyebrow")).to_have_text("Monday 7 December")
    expect(manager.locator('[data-quick="Night"]')).to_contain_text("08:00 Tue")
    manager.locator("#quickDay").fill(iso(0))
    act(manager, "quickDetails")
    manager.locator("#when").fill("")
    manager.locator("#kind").select_option("Split")
    expect(manager.locator("#start1")).to_be_visible()
    expect(manager.locator("#when")).to_have_value("")
    manager.locator("#when").fill(iso(1))
    manager.locator("#shiftNote").fill("Keep this draft")
    page.once("dialog", lambda dialog: dialog.dismiss())
    act(manager, "copyWeek")
    expect(manager.locator("#shiftNote")).to_have_value("Keep this draft")
    expect(manager.locator("#when")).to_have_value(iso(1))
    page.once("dialog", lambda dialog: dialog.accept())
    act(manager, "copyWeek")
    expect(manager.locator("#copyTo")).to_be_visible()
    act(manager,"close")
    act(manager, "publish")
    manager.locator("#pubReason").fill("Unsaved publication reason")
    page.once("dialog", lambda dialog: dialog.dismiss())
    manager.locator("#jumpWeek").fill(iso(7))
    expect(manager.locator("#jumpWeek")).to_have_value(iso(0))
    expect(manager.locator("#pubReason")).to_have_value("Unsaved publication reason")
    page.once("dialog", lambda dialog: dialog.accept())
    act(manager, "close")

    decision("publish", week=0, reason="Initial layout")
    navigate(reader, "/planner?week=0")
    groups = staff.locator(".role-row .gline")
    expect(groups.first).to_be_visible()
    groups.first.click()
    expect(groups.first).to_be_focused()
    first = groups.first.inner_text()
    next_button = staff.get_by_role("button", name="Next week")
    position = next_button.bounding_box()
    decision("movePlannerRole", role="Chef", target="Activity coordinator", position="before")
    decision("publish", week=0, reason="Reordered layout")
    body = staff.locator("body")
    body.evaluate("() => window.dispatchEvent(new Event('focus'))")
    notice = staff.locator("#newIssue")
    expect(notice).to_be_visible()
    assert next_button.bounding_box() == position
    notice.get_by_role("button").click()
    expect(notice).to_have_count(0)
    expect(groups.nth(1)).to_have_text(first)
    expect(groups.nth(1)).to_have_attribute("aria-expanded", "false")
    expect(groups.first).to_have_attribute("aria-expanded", "true")

    def fail_once(body, route):
        body.evaluate("""(_,route) => {
          const call = MaryAccess.call;
          MaryAccess.call = async (endpoint, ...args) => {
            if (endpoint.startsWith(route)) {
              MaryAccess.call = call;
              throw new Error('Temporary test interruption');
            }
            return call(endpoint,...args);
          };
        }""", route)

    fail_once(body, "planner?")
    next_button.click()
    expect(staff.locator("#jumpWeek")).to_have_value(iso(7))
    staff.get_by_role("button", name="Retry week").click()
    expect(staff.locator("#publishedGrid")).to_contain_text("hasn’t been published")

    for day in range(26):
        request(page, "view", dict(view="day", first=day, last=day))
    navigate(page, "/audit")
    open_audit_filters(manager,advanced=False)
    expect(manager.locator("#auditRows details").first).to_be_visible()
    fail_once(manager.locator("body"), "audit")
    manager.get_by_role("button", name="Search", exact=True).click()
    expect(manager.locator("#auditRows details")).to_have_count(0)
    for selector in ["#auditNext", "#auditPrev", "#auditExport"]:
        expect(manager.locator(selector)).to_be_disabled()
    manager.get_by_role("button", name="Retry search").click()
    expect(manager.locator("#auditRows details").first).to_be_visible()
    expect(manager.locator("#auditExport")).to_be_enabled()
    expect(manager.locator("#auditStatus")).to_contain_text("Page 1")
    summaries = manager.locator("#auditRows summary")
    first_page = summaries.all_text_contents()
    manager.locator("#auditNext").click()
    expect(manager.locator("#auditStatus")).to_contain_text("Page 2")
    manager.locator("#auditPrev").click()
    expect(manager.locator("#auditStatus")).to_contain_text("Page 1")
    assert summaries.all_text_contents() == first_page
    row = manager.locator("#auditRows details").first
    manager.locator("body").evaluate("""() => {
      const call = MaryAccess.call;
      MaryAccess.call = async (route, query) => {
        if (route === "audit" && query?.id) {
          await new Promise(resolve => window.releaseDetail = resolve);
          MaryAccess.call = call;
        }
        return call(route,query);
      };
    }""")
    summary = row.locator("summary")
    summary.click()
    expect(row).to_have_attribute("aria-busy", "true")
    summary.click()
    summary.click()
    row.evaluate("() => window.releaseDetail()")
    expect(row.locator("pre")).not_to_be_empty()
    expect(row.locator(".audit-links")).to_have_count(1)


if __name__ == "__main__":
    with sync_playwright() as pw, launch_browser(pw.chromium) as browser, disposable_server() as (url, password):
        with_accounts(browser, url, password, run)
