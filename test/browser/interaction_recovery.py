"""Check interrupted manager workflows and published planner navigation."""
from playwright.sync_api import expect, sync_playwright

from findings import act, disposable_server, launch_browser, login
from review13 import iso, with_accounts


def interrupt_verification(view):
    view.locator("body").evaluate("""() => {
      const transport = window.MARY_SIM || window;
      const send = transport.fetch.bind(transport);
      window.restoreVerification = () => { transport.fetch = send; };
      transport.fetch = (url, init) => {
        if (String(url).endsWith('/api/me')) {
          return Promise.reject(Error('Temporary test interruption'));
        }
        return send(url, init);
      };
      window.dispatchEvent(new Event('focus'));
    }""")
    expect(view.get_by_role("heading", name="Connection paused")).to_be_visible()
    view.get_by_role("button", name="Retry connection").evaluate(
        "b => b.addEventListener('pointerdown', window.restoreVerification, {once:true})"
    )


def picker(page, view, *rest):
    act(view, "add")
    view.locator("#quickPerson").click()
    search = view.locator("dialog.staff-picker input")
    search.fill("MH001")
    interrupt_verification(view)
    retry = view.get_by_role("button", name="Retry connection")
    retry.click()
    expect(search).to_be_visible()
    expect(search).to_be_focused()
    expect(search).to_have_value("MH001")
    search.press("Enter")
    expect(view.locator("#quickPerson")).to_have_value("MH001")
    act(view, "close")


def draft(page, view, *rest):
    act(view, "publish")
    reason = view.locator("#pubReason")
    reason.fill("Keep this publication draft")
    dialogs = []
    def dismiss(dialog):
        dialogs.append(dialog.message)
        dialog.dismiss()
    page.on("dialog", dismiss)
    try:
        interrupt_verification(view)
        view.get_by_role("button", name="Retry connection").click()
        expect(reason).to_be_visible()
        expect(reason).to_have_value("Keep this publication draft")
        assert dialogs == [], dialogs
        act(view, "close")
        assert len(dialogs) == 1
        expect(reason).to_be_visible()
    finally:
        page.remove_listener("dialog", dismiss)
    page.once("dialog", lambda dialog: dialog.accept())
    act(view, "close")


def saving(page, view, signer, other, reader, staff, navigate, request, decision):
    navigate(page, "/settings?week=0")
    act(view, "editPeriod")
    view.locator("#payWeeks").select_option("4")
    body = view.locator("body")
    body.evaluate("""() => {
      const transport = window.MARY_SIM || window;
      const send = transport.fetch.bind(transport);
      transport.fetch = async (url, init) => {
        if (String(url).endsWith('/api/decision')) {
          transport.fetch = send;
          await new Promise(resolve => window.resumeSave = resolve);
        }
        return send(url, init);
      };
    }""")
    act(view, "commitDecision")
    expect(view.locator("#drawer")).to_have_attribute("data-saving", "true")
    try:
        assert view.locator("#payWeeks").evaluate("e => e.disabled || !!e.closest('[inert]')")
        view.locator('[data-action="manageRoles"]').evaluate("button=>button.click()")
        expect(view.locator("#payWeeks")).to_be_visible()
    finally:
        body.evaluate("()=>window.resumeSave()")
    expect(view.locator("#drawer")).to_be_hidden()
    assert request(page, "rota")["ledger"]["payrollWindow"]["length"] == 4


def weeks(page, view, signer, other, reader, staff, navigate, request, decision):
    for week in (0, 1):
        decision("publish", week=week, reason="Check week filtering")
    navigate(reader, "/planner?week=0")
    select = staff.locator("#role")
    select.select_option(index=1)
    staff.locator("#jumpWeek").fill(iso(7))
    expect(select).to_have_value("")
    select.select_option(index=1)
    staff.locator("#prev").click()
    expect(select).to_have_value("")


def accounts(page, view, signer, other, reader, staff, navigate, request, decision):
    navigate(page, "/accounts?week=12")
    view.get_by_role("button", name="Create account").click()
    view.locator("#person").select_option("MH045")
    view.locator("#newName").fill("fixture.week")
    view.get_by_role("button", name="Create account").click()
    expect(view.locator(".credential")).to_be_visible()
    view.get_by_role("button", name="Done").click()
    expect(view.locator("#create")).to_be_visible()
    view.get_by_role("button", name="Manager workspace").click()
    expect(view.locator("#jumpWeek")).to_have_value(iso(12 * 7))


def routes(page, view, signer, other, reader, staff, navigate, request, decision):
    for path, selected in [("staff", "staff"), ("draft", "rota"), ("training", "training"), ("payroll", "payroll")]:
        navigate(signer, f"/{path}?week=7")
        expect(other.locator(".tab.active")).to_have_attribute("data-action", selected)
        expect(other.locator("#jumpWeek")).to_have_value(iso(49))
    other.locator('.tab[data-action="leave"]').click()
    expect(other.locator(".tab.active")).to_have_text("Leave")
    signer.reload()
    expect(other.locator(".tab.active")).to_have_text("Leave")
    expect(other.locator("#jumpWeek")).to_have_value(iso(49))
    for path in ("payroll", "audit"):
        other.get_by_role("button", name="Sign out").click()
        expect(other.locator("#loginForm")).to_be_visible()
        navigate(signer, f"/{path}?week=11")
        login(other, "fixture.signer", "Fictional-Test-Password-26")
        if path == "audit":
            expect(other.get_by_role("heading", name="Audit Log")).to_be_visible()
            other.get_by_role("button", name="Manager workspace").click()
        else:
            expect(other.locator(".tab.active")).to_have_text("Payroll")
        expect(other.locator("#jumpWeek")).to_have_value(iso(77))

    person = next(p for p in request(page, "rota")["people"] if p["id"] == "MH050")
    decision("profile", person=person["id"], name="Updated Reader", role=person["role"], sex="Not recorded")
    assert request(reader, "me")["label"] == "Updated Reader"
    navigate(reader, "/payroll?week=7")
    expect(staff.locator("#publishedGrid")).to_be_visible()
    expect(staff.locator("#jumpWeek")).to_have_value(iso(49))


def preview_password_retry(page, view, signer, other, reader, staff, navigate, request, decision):
    if not view.locator("body").evaluate("() => Boolean(window.MARY_SIM)"):
        return
    temporary = request(page, "accounts", {"action":"reset","username":"fixture.signer"})["temporaryPassword"]
    navigate(signer, "/")
    login(other, "fixture.signer", temporary)
    expect(other.locator("h1")).to_have_text("Set your password")
    signer.evaluate("""() => {
      const write = Storage.prototype.setItem;
      Storage.prototype.setItem = function(key,value) {
        if (this === localStorage) {
          Storage.prototype.setItem = write;
          throw new DOMException("Storage temporarily unavailable", "UnknownError");
        }
        return write.call(this,key,value);
      };
    }""")
    password = other.locator("#password")
    for attempt in (1, 2):
        password.fill("Fictional-Retry-Password-26")
        other.locator("#loginForm button").click()
        if attempt == 1:
            expect(other.locator("#formError")).to_contain_text("could not save")
    expect(other.locator("#jumpWeek")).to_be_visible()


def run(*args):
    for scenario in (picker, draft, saving, weeks, accounts, routes, preview_password_retry):
        scenario(*args)


if __name__ == "__main__":
    with sync_playwright() as pw, launch_browser(pw.chromium) as browser, disposable_server() as (url, password):
        with_accounts(browser, url, password, run)
