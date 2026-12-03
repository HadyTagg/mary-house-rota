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
          '<h2 id="connectionTitle">Connection paused</h2><p>Your form will reopen once your account is verified.</p><button class="btn">Retry connection</button>';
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
  const logo = '<img class="trust-logo" src="/martha-trust-logo.png" width="260" height="239" alt="Martha Trust">';
  window.MaryAccess = {
    logo,
    managerTabs,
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
        '<div class="weeknav"><button class="arrowbtn" id="prev" data-action="prev" aria-label="Previous week"' + (validWeek(week - 1) ? "" : " disabled") + '>‹</button>' +
        '<button class="arrowbtn" id="next" data-action="next" aria-label="Next week"' + (validWeek(week + 1) ? "" : " disabled") + '>›</button>' +
        '<input type="date" id="jumpWeek" class="jump-date" aria-label="Go to week containing date" value="' + isoDay(week*7) + '"></div>' +
        '<span class="week-range" aria-live="polite">' + title + '</span></nav>';
    },
    header(element,me,week,current) {
      const brand = document.createElement("div");
      brand.className = "brand";
      brand.innerHTML = logo + "<span>Mary House rota</span>";
      const nav = document.createElement("nav");
      nav.className = "topright";
      nav.setAttribute("aria-label","Main menu");
      function item(label,to,selected=false) {
        const button = document.createElement("button");
        button.className = "mast-link";
        button.dataset.access = to;
        button.textContent = label;
        if (selected) button.setAttribute("aria-current","page");
        nav.append(button);
      }
      if (me) {
        const identityLabel = document.createElement("span");
        identityLabel.className = "environment";
        identityLabel.textContent = me.label || me.username;
        nav.append(identityLabel);
        if (!me.temporary) {
          if (me.access === "Manager") item("Manager workspace","/manager?week="+week,current==="manager");
          item("Published planner","/planner?week="+week,current==="planner");
          if (me.access === "Manager") item("Settings","/settings?week="+week,current==="settings");
          if(me.access==="Manager")item("Audit Log","/audit?week="+week,current==="audit");
        }
        item("Sign out","logout");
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
