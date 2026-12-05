// Use the stored action for filtering so historical records keep their original meaning.
export const auditAreas = {
  "Rota": ["Add shift","Edit shift","Save shift","withdraw","copyWeek","shiftNote","publish","agencyBooking","deleteAgencyBooking","View rota","View day","View checks","View overview","View published planner","Load manager workspace"],
  "Staff & settings": ["agencyProfile","agencyWorkerProfile","shiftType","deleteShiftType","profile","archiveStaff","contract","agreement","deleteAgreement","withdrawAgreementOverride","role","movePlannerRole","overviewRoles","target","shiftTimes","fridayLong","View staff","View profile","View settings"],
  "Leave & attendance": ["booking","departure","clearSickness","actual","View leave"],
  "Training": ["session","attendance","deleteTraining","View training","View session"],
  "Payroll": ["close","unlock","correction","payrollWindow","exceptionalPay","View payroll","View print payroll"],
  "Accounts": ["Sign in","Sign out","Change password","View accounts","Account create","Account reset","Account access","Deactivate archived account","Initialise manager"],
  "Audit": ["Search audit","View audit event","Request audit export","Export audit CSV","Audit access"],
  "System": ["Initialise roster","Seed profile","Upgrade rota storage","Audit coverage began","Request"]
};
const actionLabels = {
  withdraw:"Withdraw shift", copyWeek:"Copy rota week", shiftNote:"Update shift note", publish:"Publish rota",
  agencyBooking:"Save agency booking", deleteAgencyBooking:"Delete agency booking", profile:"Save staff profile",
  archiveStaff:"Change staff archive status", contract:"Update contract hours", agreement:"Save flexible agreement",
  deleteAgreement:"Delete flexible agreement", withdrawAgreementOverride:"Withdraw agreement override",
  role:"Save role", movePlannerRole:"Reorder planner roles", overviewRoles:"Update overview roles",
  agencyProfile:"Manage agency", agencyWorkerProfile:"Manage agency worker",
  shiftType:"Save shift type", deleteShiftType:"Retire shift type",
  target:"Change staffing targets", shiftTimes:"Change shift times", fridayLong:"Change Friday long day",
  booking:"Update leave booking", departure:"Record sickness departure", clearSickness:"Clear sickness",
  actual:"Record attendance", session:"Save training session", attendance:"Record training attendance",
  deleteTraining:"Delete training session", close:"Sign payroll period", unlock:"Unlock payroll period",
  correction:"Correct payroll", payrollWindow:"Change payroll period", exceptionalPay:"Update exceptional pay",
  "Account reset":"Reset account password", "Account create":"Create account", "Account access":"Change account access",
  "View print payroll":"Print payroll", "Search audit":"Search audit log"
};
export function auditActionLabel(action) {
  return Object.hasOwn(actionLabels,action) ? actionLabels[action] : action || "Unspecified action";
}
export function auditArea(action) {
  return Object.keys(auditAreas).find(area=>auditAreas[area].includes(action)) || "Other";
}

export function rejectedAuditAction(route,input) {
  if (route==="/api/login") return "Sign in";
  if (route==="/api/logout") return "Sign out";
  if (route==="/api/password") return "Change password";
  if (route==="/api/shift") return input.id ? "Edit shift" : "Add shift";
  if (route==="/api/decision" && /^[A-Za-z]{1,32}$/.test(input.type ?? "")) return input.type;
  if (route==="/api/accounts" && ["create","reset","access"].includes(input.action)) return "Account "+input.action;
  if (route==="/api/accounts" || route==="/accounts") return "View accounts";
  if (route.startsWith("/api/audit") || route==="/audit") return "Audit access";
  return "Request";
}
