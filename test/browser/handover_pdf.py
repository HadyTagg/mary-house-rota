"""Capture the payroll print document and inspect the rendered Chromium PDF."""
import re
import subprocess
from playwright.sync_api import expect


def prepare_print(v):
    # Capture the complete document and its actual print styles at the browser print boundary.
    v.locator("body").evaluate("""body => {window.printHTML=null;window.print=()=>{
      const copy=document.documentElement.cloneNode(true);
      copy.querySelectorAll('script,link,style').forEach(el=>el.remove());
      const style=document.createElement('style');
      style.textContent=Array.from(document.styleSheets,s=>Array.from(s.cssRules,r=>r.cssText).join('\\n')).join('\\n');
      copy.querySelector('head').append(style);window.printHTML=copy.outerHTML;
      body.dataset.printed='yes';
    };delete body.dataset.printed;}""")

def printed(page,v):
    expect(v.locator("body")).to_have_attribute("data-printed","yes")
    output=page.context.new_page()
    try:
        output.set_content(v.locator("body").evaluate("()=>window.printHTML"))
        output.emulate_media(media="print")
        expect(output.locator(".payScroll:visible")).to_have_count(1)
        pdf=output.pdf(prefer_css_page_size=True)
        return subprocess.check_output(["pdftotext","-layout","-","-"],input=pdf).decode()
    finally:
        output.close()


def assert_pdf_week(text,week_index,expected):
    block=text.split(f"Week {week_index+1} ·",1)[1].split("Week ",1)[0].split("Period total",1)[0]
    # Dates wrap in the first column. Numeric payroll columns are on a single row.
    lines=[re.findall(r"(?<!\S)-?\d+(?:\.\d+)?(?!\S)",line) for line in block.splitlines()]
    # All current reports include the two unpaid leave columns.
    columns = 14
    assert any(len(nums) >= columns and all(float(nums[-columns:][k]) == x for k,x in expected.items()) for nums in lines),block
