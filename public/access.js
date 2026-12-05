import {uiIcon, setButtonLabel} from "./ui-icons.js";
import {managerTabs} from "./manager-routes.js";
import {currentWeek, isoDay, validWeek} from "./rota-time.js";
(() => {
  const sim = window.MARY_SIM;
  const path = () => (sim ? sim.path() : location.pathname);
  const go = (p) => (sim ? sim.navigate(p) : location.replace(p));
  const clear = () => {
    document.querySelector("#drawer")?.replaceChildren();
    document.body.replaceChildren();
  };
  let identity = null,
    ended = false,
    checkRunning = false;
  const broadcast =
    typeof BroadcastChannel !== "undefined" && !sim
      ? new BroadcastChannel("mary-house-session")
      : null;
  const sync = () => {
    broadcast?.postMessage("changed");
    if (!sim)
      try {
        localStorage.setItem("mh-auth-event", String(Date.now()));
        localStorage.removeItem("mh-auth-event");
      } catch {}
  };
  const expired = () => {
    if (ended) return;
    ended = true;
    window.MaryAccess.ending = true;
    try {
      sessionStorage.removeItem("mh-grid-rowan-rota-v3");
      sessionStorage.removeItem("mh-test-decision-receipt");
    } catch {}
    clear();
    go("/");
  };
  const call = async (endpoint, body) => {
    const init =
      body === undefined
        ? {}
        : {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(body),
          };
    const res = await (sim
      ? sim.fetch("/api/" + endpoint, init)
      : fetch("/api/" + endpoint, {
          ...init,
          cache: "no-store",
          credentials: "same-origin",
        }));
    const data = await res.json();
    if (!res.ok) {
      if(identity && res.status===401)expired();
      else if(identity && res.status===403 && endpoint!=="me")await recheck();
      throw Object.assign(Error(data.error || "Request failed."), {
        status: res.status,
      });
    }
    return data;
  };
  let pausedFocus;
  const recheck = async () => {
    if (!identity || ended || checkRunning) return;
    checkRunning = true;
    try {
      const a = await call("me");
      if (
        a.username !== identity.username ||
        a.access !== identity.access ||
        a.temporary !== identity.temporary
      )
        expired();
      else if (document.querySelector("#connectionVeil")) {
        const veil = document.querySelector("#connectionVeil");
        veil.close();
        veil.remove();
        if (pausedFocus?.isConnected) pausedFocus.focus({preventScroll:true});
        pausedFocus = null;
      }
    } catch (err) {
      if (err.status === 401 || err.status === 403) expired();
      else if (!ended && !document.querySelector("#connectionVeil")) {
        pausedFocus = document.activeElement;
        const veil = document.createElement("dialog");
        veil.id = "connectionVeil";
        veil.setAttribute("aria-labelledby", "connectionTitle");
        veil.innerHTML =
          '<header class="window-head"><h2 id="connectionTitle">Connection paused</h2></header><p>Your form will reopen once your account is verified.</p><button class="btn">' + uiIcon("refresh") + 'Retry connection</button>';
        veil.oncancel = event => event.preventDefault();
        document.body.append(veil);
        veil.showModal();
        veil.querySelector("button").onclick = recheck;
      }
    } finally {
      checkRunning = false;
    }
  };
  window.addEventListener("focus", recheck);
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) recheck();
  });
  window.addEventListener("pageshow", (e) => {
    if (e.persisted) {
      ended = false;
      expired();
    }
  });
  window.addEventListener("pagehide", () => {
    ended = true;
    clear();
  });
  window.addEventListener("storage", (e) => {
    if (e.key === "mh-auth-event") recheck();
  });
  if (broadcast) broadcast.onmessage = recheck;
  setInterval(recheck, 12000);
  const root = document.documentElement;
  const fullscreenClass = "planner-fullscreen";
  let plannerScrollY = 0;
  let plannerZoom = 100;
  const minZoom = 60, maxZoom = 140;
  function zoomControls() {
    return '<div class="planner-zoom" role="group" aria-label="Planner zoom">' +
      '<button type="button" class="btn" data-zoom="-10" aria-label="Zoom out" title="Zoom out"' +
      (plannerZoom === minZoom ? ' disabled' : '') + '>' + uiIcon("minus") + '</button>' +
      '<output aria-label="Planner zoom level">' + plannerZoom + '%</output>' +
      '<button type="button" class="btn" data-zoom="10" aria-label="Zoom in" title="Zoom in"' +
      (plannerZoom === maxZoom ? ' disabled' : '') + '>' + uiIcon("plus") + '</button></div>';
  }
  function fullscreenButton(exit) {
    const label = exit ? "Exit full screen" : "Full screen";
    return '<button type="button" class="btn planner-screen-button" data-planner-screen="' + (exit ? "exit" : "enter") +
      '" aria-label="' + label + '" title="' + label + '">' + uiIcon(exit ? "contract" : "full") + '<span>' + label + '</span></button>';
  }
  const hasPopovers = "popover" in HTMLElement.prototype;
  let noteNumber = 0;
  function withPlannerNote(card, escapedNote) {
    if (!escapedNote) return card;
    const id = "planner-note-" + ++noteNumber;
    return '<div class="noted-card">' + card +
      '<button type="button" class="note-indicator" popovertarget="' + id + '" aria-haspopup="dialog" aria-label="View note" title="View note">' +
      '<svg aria-hidden="true" viewBox="0 0 16 16"><path d="M3 2.5h10v7L9 13.5H3z M9 13.5v-4h4 M5.5 5.5h5 M5.5 8h2.5"/></svg></button>' +
      '<dialog popover id="' + id + '" class="note-popover" aria-label="Note" aria-describedby="' + id + '-text">' +
      '<div class="note-heading window-head"><strong>Note</strong><button type="button" class="iconbtn" autofocus aria-label="Close note" popovertarget="' + id + '" popovertargetaction="hide">' +
      '<svg aria-hidden="true" viewBox="0 0 16 16"><path d="m4 4 8 8 M12 4l-8 8"/></svg></button></div>' +
      '<p id="' + id + '-text" dir="auto">' + escapedNote + '</p></dialog></div>';
  }
  if (!hasPopovers) {
    document.addEventListener("click", event => {
      const button = event.target.closest(".noted-card button[popovertarget]");
      if (!button) return;
      const note = document.getElementById(button.getAttribute("popovertarget"));
      if (note.open) note.close();
      else note.showModal();
    });
  }
  function leavePlannerFullscreen() {
    if (!root.classList.contains(fullscreenClass)) return;
    root.classList.remove(fullscreenClass);
    if (document.fullscreenElement === root) document.exitFullscreen().catch(() => {});
    window.scrollTo(0, plannerScrollY);
    if (!document.querySelector("#drawer:not([hidden]), dialog[open]")) {
      (document.querySelector('[data-planner-screen="enter"]') || document.querySelector("#jumpWeek"))?.focus({preventScroll:true});
    }
  }
  document.addEventListener("click", async event => {
    const zoom = event.target.closest(".planner-zoom button");
    if (zoom && root.classList.contains(fullscreenClass)) {
      plannerZoom = Math.min(maxZoom, Math.max(minZoom, plannerZoom + Number(zoom.dataset.zoom)));
      root.style.setProperty("--planner-zoom", plannerZoom / 100);
      const controls = zoom.parentElement;
      controls.querySelector("output").value = plannerZoom + "%";
      controls.querySelector('[data-zoom="-10"]').disabled = plannerZoom === minZoom;
      controls.querySelector('[data-zoom="10"]').disabled = plannerZoom === maxZoom;
      return;
    }
    const button = event.target.closest("[data-planner-screen]");
    if (!button) return;
    if (button.dataset.plannerScreen === "exit") return leavePlannerFullscreen();
    plannerScrollY = window.scrollY;
    root.classList.add(fullscreenClass);
    document.querySelector('[data-planner-screen="exit"]').focus({preventScroll:true});
    if (document.fullscreenEnabled) {
      try {
        await root.requestFullscreen();
        // The user may already have left the planner while the browser was switching.
        if (!root.classList.contains(fullscreenClass) && document.fullscreenElement === root) await document.exitFullscreen();
      } catch { /* Keep the viewport-filling layout when native fullscreen is unavailable. */ }
    }
  });
  document.addEventListener("fullscreenchange", () => {
    if (!document.fullscreenElement) leavePlannerFullscreen();
  });
  document.addEventListener("keydown", event => {
    if (event.key === "Escape" && !event.defaultPrevented &&
        (!hasPopovers || !document.querySelector(".note-popover:popover-open")) &&
        !document.querySelector("#drawer:not([hidden]), dialog[open]")) leavePlannerFullscreen();
  });
  const brandIdentity =
    '<img class="trust-logo" src="/martha-trust-logo.png" width="260" height="239" alt="Martha Trust">' +
    '<span class="brand-copy"><strong aria-hidden="true">Martha Trust</strong><span>Mary House rota</span></span>';
  window.MaryAccess = {
    pageTitle(label) { document.title = label+" · Mary House rota · Martha Trust"; },
    brandIdentity,
    managerTabs,
    withPlannerNote,
    plannerFullscreenButton: fullscreenButton(false),
    leavePlannerFullscreen,
    replaceWeek(path, week) {
      const target = path + "?week=" + week;
      if (sim) sim.replaceRoute(target);
      else history.replaceState(history.state, "", target + location.hash);
    },
    sim: !!sim,
    path,
    go,
    call,
    currentWeek,
    weekNavigation(week, title) {
      return '<nav class="week-title" aria-label="Week navigation">' +
        '<div class="weeknav"><button class="arrowbtn" id="prev" data-action="prev" aria-label="Previous week"' + (validWeek(week - 1) ? "" : " disabled") + '>' + uiIcon("left") + '</button>' +
        '<button class="arrowbtn" id="next" data-action="next" aria-label="Next week"' + (validWeek(week + 1) ? "" : " disabled") + '>' + uiIcon("right") + '</button>' +
        '<input type="date" id="jumpWeek" class="jump-date" aria-label="Go to week containing date" value="' + isoDay(week*7) + '"></div>' +
        '<span class="week-range" aria-live="polite">' + title + '</span>' + zoomControls() + fullscreenButton(true) + '</nav>';
    },
    header(element,me,week,current) {
      const brand = document.createElement("div");
      brand.className = "brand";
      brand.innerHTML = brandIdentity;
      const nav = document.createElement("nav");
      nav.className = "topright";
      nav.setAttribute("aria-label","Main menu");
      function item(label,to,icon,selected=false,compactLabel=label) {
        const button = document.createElement("button");
        button.className = "mast-link";
        button.dataset.access = to;
        if (compactLabel !== label) {
          button.innerHTML = uiIcon(icon);
          const full = document.createElement("span");
          full.className = "mast-full";
          full.textContent = label;
          const compact = document.createElement("span");
          compact.className = "mast-compact";
          compact.textContent = compactLabel;
          button.append(full,compact);
          button.setAttribute("aria-label",label);
        } else setButtonLabel(button, icon, label);
        if (selected) button.setAttribute("aria-current","page");
        nav.append(button);
      }
      if (me) {
        const identityLabel = document.createElement("span");
        identityLabel.className = "environment";
        identityLabel.textContent = me.label || me.username;
        nav.append(identityLabel);
        if (!me.temporary) {
          if (me.access === "Manager") item("Manager workspace","/manager?week="+week,"grid",current==="manager","Manager");
          item("Published planner","/planner?week="+week,"cal",current==="planner","Published");
          if (me.access === "Manager") item("Settings","/settings?week="+week,"sliders",current==="settings");
          if(me.access==="Manager")item("Audit Log","/audit?week="+week,"history",current==="audit","Audit");
        }
        item("Sign out","logout","exit");
      }
      element.replaceChildren(brand,nav);
    },
    monitor: (a) => {
      identity = a;
    },
    sync,
    async signout() {
      try {
        await call("logout", {});
        identity = null;
        sync();
        expired();
      } catch {
        const box = document.querySelector("#toast");
        if (box)
          box.textContent =
            "Sign out could not be confirmed. Please try again.";
      }
    },
  };
  document.addEventListener("click", (e) => {
    const el = e.target.closest("[data-access]");
    if (!el) return;
    const a = el.dataset.access;
    if (a === "logout") window.MaryAccess.signout();
    else go(a);
  });
})();
