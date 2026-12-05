"""Verify preview edits survive a full localStorage quota and a new browser tab."""
import sys
from pathlib import Path
from playwright.sync_api import expect, sync_playwright
from findings import launch_browser, login


def call(page, path, body=None):
    result = page.evaluate("""async ([path, body]) => {
      const response = await MarySimulator.fetch('/api/' + path, body ? {body:JSON.stringify(body)} : {});
      return [response.status, await response.json()];
    }""", [path, body])
    assert result[0] == 200, result
    return result[1]


def choose(page, band, role):
    rev = call(page, "rota")["ledger"]["rev"]
    call(page, "decision", {"type":"overviewRoles", "rolesByBand":{band:[role]}, "rev":rev})


def sign_in(page, url):
    page.goto(url)
    view = page.frame_locator("iframe")
    login(view, "rowan.ellis", "Rowan-Demo-26")
    expect(view.get_by_role("button", name="Sign out")).to_be_visible()


def run(browser, html, existing):
    context = browser.new_context()
    url = "http://localhost/rota-preview"
    context.route(url, lambda route: route.fulfill(content_type="text/html", body=html))
    context.route("http://localhost/blank", lambda route: route.fulfill(content_type="text/html", body=""))
    page = context.new_page()
    if existing:
        sign_in(page, url)
        choose(page, "Night", "Chef")
    else:
        page.goto("http://localhost/blank")
    # Fill only this disposable origin, including the space left after its legacy snapshot.
    page.evaluate("""() => {
      let value = '';
      for (let size = 1 << 20; size >= 1; size >>= 1) {
        for (;;) {
          const next = value + 'x'.repeat(size);
          try { localStorage.setItem('quota-fixture', next); value = next; }
          catch (e) { if (e.name !== 'QuotaExceededError') throw e; break; }
        }
      }
    }""")
    if not existing:
        sign_in(page, url)
    choose(page, "Early", "Chef")
    page.close()
    reopened = context.new_page()
    sign_in(reopened, url)
    saved = call(reopened, "rota")["ledger"]["overviewRolesByBand"]
    assert saved["Early"] == ["Chef"] and (not existing or saved["Night"] == ["Chef"]), saved
    assert reopened.evaluate("localStorage.getItem('quota-fixture').length") > 0
    context.close()


if __name__ == "__main__":
    document = Path(sys.argv[1]).read_bytes()
    with sync_playwright() as pw, launch_browser(pw.chromium) as browser:
        for existing in [False, True]:
            run(browser, document, existing)
            print("PASS full localStorage, edit and reopen; previous rota:", existing, flush=True)
