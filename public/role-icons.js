// These identifiers are saved with roles and issued rotas. Labels can change independently.
export const roleIconGroups = {
  "Care and clinical": {
    people: "General staff", stethoscope: "Nursing", badge: "Senior care", heart: "Care and support",
    mobility: "Physiotherapy", therapy: "Therapy", pill: "Pharmacy", speech: "Speech therapy",
    foot: "Foot care", tooth: "Dental care", ear: "Hearing care", eye: "Vision care",
  },
  "Daily living and wellbeing": {
    palette: "Activities", music: "Music", sprout: "Gardening", book: "Learning",
    cup: "Hospitality", cutlery: "Catering", apple: "Nutrition", sun: "Wellbeing",
    hands: "Volunteering", moon: "Night care",
  },
  "Home operations": {
    broom: "Housekeeping", laundry: "Laundry", wrench: "Maintenance", home: "Home management",
    phone: "Reception", file: "Administration", shield: "Safeguarding", van: "Transport",
  },
};
export const roleIconLabels = Object.assign({}, ...Object.values(roleIconGroups));
const defaultRoleIcons = {
  "Registered nurse": "stethoscope", "Senior support": "badge", "Support worker": "heart",
  Chef: "cutlery", Housekeeper: "broom", "Laundry assistant": "laundry",
  "Maintenance supervisor": "wrench", "Activity coordinator": "palette", "Therapy lead": "therapy",
};
export function resolvedRoleIcon(id, icon) {
  if (typeof icon === "string" && Object.hasOwn(roleIconLabels, icon)) return icon;
  return Object.hasOwn(defaultRoleIcons, id) ? defaultRoleIcons[id] : "people";
}
