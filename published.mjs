import {applyDecision} from "./public/core.js";
export {publishedWeek, latestPublication} from "./public/published-planner.js";

export function publishDemo(d) {
  // Leave one future assignment ready for a manager to rehearse a nurse change.
  const tuesday = d.shifts.find(
    (s) => s.day === 1 && s.kind === "Night" && s.person === "MH007",
  );
  if (tuesday)
    d.ledger.actuals = d.ledger.actuals.filter((a) => a.id !== tuesday.id);
  applyDecision(
    d,
    {
      type: "publish",
      week: 0,
      rev: d.ledger.rev,
      reason: "Fictional opening week for staff access testing.",
    },
    "Demo setup",
    "2026-11-17T12:00:00Z",
  );
  return d;
}
