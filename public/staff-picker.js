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

// Use the options from the open form so eligibility, archived profiles and signed names stay in scope.
export function installStaffPickers() {
  const selector = "select[data-staff-picker]:enabled";
  function open(select, initial = "") {
    const allowMatches = select.hasAttribute("data-match-query");
    const dialog = document.createElement("dialog");
    dialog.className = "staff-picker";
    dialog.setAttribute("aria-labelledby", "staffPickerTitle");
    dialog.innerHTML = '<header class="window-head"><h2 id="staffPickerTitle">Choose a staff member</h2>' +
      '<button type="button" class="btn">' + uiIcon("x") + 'Cancel</button></header>' +
      '<label class="field">Find staff by name or ID<input type="search" autocomplete="off"></label>' +
      (allowMatches ? '<button type="button" class="btn apply-matches" hidden></button>' : '') +
      '<div class="staff-picker-results"></div><p role="status"></p>';
    const input = dialog.querySelector("input");
    const list = dialog.querySelector(".staff-picker-results");
    const cancel = dialog.querySelector("button");
    const status = dialog.querySelector('[role="status"]');
    const applyMatches = dialog.querySelector(".apply-matches");
    const options = Array.from(select.options).filter(option => !option.disabled && !option.hidden &&
      !(allowMatches && option.value === "@matches"));
    function filter() {
      const query = input.value.trim().toLowerCase();
      const buttons = [];
      for (const option of options) {
        if (!(option.label + " " + option.value).toLowerCase().includes(query)) continue;
        const button = document.createElement("button");
        button.type = "button";
        button.value = option.value;
        button.textContent = option.label;
        if (option.value) {
          const id = document.createElement("small");
          id.textContent = option.value;
          button.append(id);
        }
        button.insertAdjacentHTML("beforeend", uiIcon(option.selected ? "check" : "right"));
        if (option.selected) button.setAttribute("aria-current", "true");
        buttons.push(button);
      }
      if (applyMatches) {
        const count = buttons.filter(button => button.value).length;
        applyMatches.hidden = !query;
        setButtonLabel(applyMatches, "people", "Show matching staff (" + count + ")");
      }
      list.replaceChildren(...buttons);
      list.scrollTop = 0;
      status.textContent = buttons.length ? "" : "No matching staff.";
    }
    function close() {
      dialog.close();
      dialog.remove();
      if (select.isConnected && !select.disabled) select.focus();
    }
    if (applyMatches) applyMatches.onclick = () => {
      const query = input.value.trim();
      close();
      select.dispatchEvent(new CustomEvent("staffmatches", {bubbles: true, detail: query}));
    };
    cancel.onclick = close;
    dialog.oncancel = event => { event.preventDefault(); close(); };
    list.onclick = event => {
      const button = event.target.closest("button");
      if (!button) return;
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
        if (list.children.length === 1) list.firstElementChild.click();
        else if (applyMatches && !applyMatches.hidden) applyMatches.click();
        else list.firstElementChild?.focus();
      }
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault();
        const next = !list.contains(event.target) ? list.firstElementChild :
          event.key === "ArrowDown" ? event.target.nextElementSibling : event.target.previousElementSibling;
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
    if (event.button === 0 && event.target.matches(selector)) event.preventDefault();
  });
  document.addEventListener("click", event => {
    if (!event.target.matches(selector)) return;
    event.preventDefault();
    open(event.target);
  });
  document.addEventListener("keydown", event => {
    if (!event.target.matches(selector) || event.ctrlKey || event.metaKey) return;
    const typed = event.key.length === 1 && event.key !== " " && !event.altKey;
    if (!typed && !["Enter"," ","ArrowDown","ArrowUp","F4"].includes(event.key)) return;
    event.preventDefault();
    open(event.target, typed ? event.key : "");
  });
}
