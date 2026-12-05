import {uiIcon, setButtonLabel} from "./ui-icons.js";
const plannerNameOrder = new Intl.Collator("en-GB", {sensitivity:"base", numeric:true});

function plannerNameParts(name) {
  const comma = name.indexOf(",");
  if (comma > 0) return [name.slice(0, comma).trim(), name.slice(comma + 1).trim()];
  const words = name.trim().split(/\s+/u);
  const surname = words.pop();
  return [surname, words.join(" ")];
}

export function comparePlannerStaff(a, b) {
  const [surnameA, givenA] = plannerNameParts(a.name);
  const [surnameB, givenB] = plannerNameParts(b.name);
  return plannerNameOrder.compare(surnameA, surnameB) || plannerNameOrder.compare(givenA, givenB);
}

function foldStaffText(text) {
  return text.toLocaleLowerCase("en-GB").normalize("NFD").replace(/\p{M}/gu,"");
}

export function staffSearchMatcher(query) {
  const words = foldStaffText(query.trim()).split(/\s+/);
  return text => {
    const value = foldStaffText(text);
    return words.every(word=>value.includes(word));
  };
}

// Use the options from the open form so eligibility, archived profiles and signed names stay in scope.
export function installStaffPickers() {
  const selector = "select[data-staff-picker]:enabled, button[data-staff-picker-for]:enabled";
  function open(trigger, initial = "") {
    const select = trigger.dataset.staffPickerFor ? document.getElementById(trigger.dataset.staffPickerFor) : trigger;
    const allowMatches = select.hasAttribute("data-match-query");
    const agency = select.dataset.staffPicker === "agency";
    const multiple = select.multiple;
    const chosen = new Set(Array.from(select.selectedOptions, option=>option.value));
    const title = multiple ? "Choose attendees" : agency ? "Choose an agency worker" : "Choose a staff member";
    const searchLabel = select.dataset.searchLabel || (agency ? "Find a worker by name" : "Find staff by name or ID");
    const dialog = document.createElement("dialog");
    dialog.className = "staff-picker";
    dialog.setAttribute("aria-labelledby", "staffPickerTitle");
    dialog.innerHTML = '<header class="window-head"><h2 id="staffPickerTitle">'+title+'</h2>' +
      '<button type="button" class="btn">' + uiIcon("x") + 'Cancel</button></header>' +
      '<label class="field"><span></span><input type="search" autocomplete="off"></label>' +
      (allowMatches ? '<button type="button" class="btn apply-matches" hidden></button>' : '') +
      '<div class="staff-picker-results"></div><p role="status"></p>' +
      (multiple ? '<footer><output aria-label="Selected attendees"></output><button type="button" class="btn primary">'+uiIcon("check")+'Apply selection</button></footer>' : '');
    dialog.querySelector("label > span").textContent = searchLabel;
    const input = dialog.querySelector("input");
    const list = dialog.querySelector(".staff-picker-results");
    const cancel = dialog.querySelector("button");
    const status = dialog.querySelector('[role="status"]');
    const applyMatches = dialog.querySelector(".apply-matches");
    const options = Array.from(select.options).filter(option => !option.disabled && !option.hidden &&
      !(allowMatches && option.value === "@matches"));
    const searchEntries = options.map(option => {
      const group = option.closest("optgroup")?.label;
      const text = [option.label, agency ? group : option.value, option.dataset.searchAlias].filter(Boolean).join(" ");
      return {option,group,text};
    });
    let buttons = [];
    function filter() {
      const query = input.value.trim();
      const matches = staffSearchMatcher(query);
      const fragment = document.createDocumentFragment();
      let section = fragment, previousGroup;
      buttons = [];
      for (const {option,group,text} of searchEntries) {
        if (!matches(text)) continue;
        if (group && group !== previousGroup) {
          section = document.createElement("section");
          section.setAttribute("aria-label",group);
          const heading = document.createElement("h3");
          heading.textContent = group;
          section.append(heading);
          fragment.append(section);
        }
        previousGroup = group;
        const button = document.createElement("button");
        button.type = "button";
        button.value = option.value;
        const name = document.createElement("span");
        name.textContent = option.label;
        button.append(name);
        if (!agency && option.value) {
          const id = document.createElement("small");
          id.textContent = option.value;
          button.append(id);
        }
        if (multiple) {
          button.setAttribute("aria-pressed",String(chosen.has(option.value)));
          button.insertAdjacentHTML("beforeend", uiIcon("check"));
        } else {
          button.insertAdjacentHTML("beforeend", uiIcon(option.selected ? "check" : "right"));
          if (option.selected) button.setAttribute("aria-current", "true");
        }
        section.append(button);
        buttons.push(button);
      }
      if (applyMatches) {
        const count = buttons.filter(button => button.value).length;
        applyMatches.hidden = !query;
        setButtonLabel(applyMatches, "people", "Show matching staff (" + count + ")");
      }
      list.replaceChildren(fragment);
      list.scrollTop = 0;
      status.textContent = buttons.length ? "" : agency ? "No matching agency workers." : "No matching staff.";
    }
    function close() {
      dialog.close();
      dialog.remove();
      if (trigger.isConnected && !trigger.disabled) trigger.focus();
    }
    if (applyMatches) applyMatches.onclick = () => {
      const query = input.value.trim();
      close();
      select.dispatchEvent(new CustomEvent("staffmatches", {bubbles: true, detail: query}));
    };
    cancel.onclick = close;
    dialog.oncancel = event => { event.preventDefault(); close(); };
    const count = dialog.querySelector("output");
    if (multiple) {
      count.value = chosen.size+" selected";
      dialog.querySelector("footer button").onclick = () => {
        close();
        if (!select.isConnected || select.disabled || options.every(o=>o.selected===chosen.has(o.value))) return;
        for (const option of options) option.selected = chosen.has(option.value);
        select.dispatchEvent(new Event("input", {bubbles:true}));
        select.dispatchEvent(new Event("change", {bubbles:true}));
      };
    }
    list.onclick = event => {
      const button = event.target.closest("button");
      if (!button) return;
      if (multiple) {
        if (chosen.has(button.value)) chosen.delete(button.value);
        else chosen.add(button.value);
        button.setAttribute("aria-pressed",String(chosen.has(button.value)));
        count.value = chosen.size+" selected";
        return;
      }
      close();
      if (!select.isConnected || select.disabled || select.value === button.value) return;
      select.value = button.value;
      select.dispatchEvent(new Event("input", {bubbles: true}));
      select.dispatchEvent(new Event("change", {bubbles: true}));
    };
    dialog.onkeydown = event => {
      event.stopPropagation();
      if (event.key === "Escape") {
        event.preventDefault();
        close();
        return;
      }
      if (event.target === input && event.key === "Enter") {
        event.preventDefault();
        if (buttons.length === 1) buttons[0].click();
        else if (applyMatches && !applyMatches.hidden) applyMatches.click();
        else buttons[0]?.focus();
      }
      if ((event.target===input || list.contains(event.target)) && (event.key === "ArrowDown" || event.key === "ArrowUp")) {
        event.preventDefault();
        const index = buttons.indexOf(event.target);
        const next = index < 0 ? buttons[0] : buttons[index + (event.key === "ArrowDown" ? 1 : -1)];
        (next || input).focus();
      }
    };
    input.oninput = filter;
    input.value = initial || select.dataset.matchQuery || "";
    filter();
    document.body.append(dialog);
    dialog.showModal();
    input.focus();
    if (!initial) input.select();
  }
  // Keep the native select as the form control, including its label and current value.
  document.addEventListener("mousedown", event => {
    if (event.button === 0 && event.target.closest(selector)) event.preventDefault();
  });
  document.addEventListener("click", event => {
    const trigger = event.target.closest(selector);
    if (!trigger) return;
    event.preventDefault();
    open(trigger);
  });
  document.addEventListener("keydown", event => {
    if (!event.target.matches(selector) || event.ctrlKey || event.metaKey) return;
    const typed = event.key.length === 1 && event.key !== " " && !event.altKey;
    if (!typed && !["Enter"," ","ArrowDown","ArrowUp","F4"].includes(event.key)) return;
    event.preventDefault();
    open(event.target, typed ? event.key : "");
  });
}
