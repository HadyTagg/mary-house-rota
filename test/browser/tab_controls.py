"""Reach the controls inside the responsive management tab headings."""


def tab_control(view, name):
    control = view.locator("#" + name)
    if not control.is_visible():
        if name == "handoverChoice":
            view.get_by_text("Handover options", exact=True).click()
        else:
            view.locator(".booking-filter-toggle").click()
    return control


def match_staff(view, name, query):
    tab_control(view, name).click()
    picker = view.locator("dialog.staff-picker")
    picker.get_by_role("searchbox").fill(query)
    picker.get_by_role("button", name="Show matching staff").click()
