export const plannerIcons = {
  early: "M3 17h18 M2 20h20 M7 16a5 5 0 0 1 10 0 M12 3v4 M4 9l3 2 M20 9l-3 2",
  late: "M3 17h18 M2 20h20 M7 16a5 5 0 0 1 10 0 M12 3v5 M9 5l3 3 3-3",
  sun: "M16 12a4 4 0 1 1-8 0 4 4 0 0 1 8 0 M12 2v3 M12 19v3 M2 12h3 M19 12h3 M5 5l2 2 M17 17l2 2 M5 19l2-2 M17 7l2-2",
  moon: "M20 15A9 9 0 0 1 9 3a9 9 0 0 0 11 12z",
  clock: "M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0 M12 6v6l4 2",
  book: "m2 9 10-5 10 5-10 5z M5 11v5c4 3 10 3 14 0v-5 M22 9v7",
  heart: "M20 5a5 5 0 0 0-8 1 5 5 0 0 0-8-1c-3 3-2 6 1 9l7 6 7-6c3-3 4-6 1-9Z",
  unpaid: "M3 5h18v14H3z M7 12h10",
  unavailable: "M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0 M8 12h8",
  alert: "M11 4 2 20h20L13 4z M12 9v5 M12 17h.01",
  cal: "M3 5h18v16H3z M7 3v4 M17 3v4 M3 10h18",
  people: "M9 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8 M2 21v-2a7 7 0 0 1 14 0v2 M16 5a4 4 0 0 1 0 7 M18 15c3 1 4 3 4 6",
  dependants: "M8 10a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7Z M2 21v-3a6 6 0 0 1 11-3 M17 13a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5Z M12.5 21v-2a4.5 4.5 0 0 1 9 0v2",
  sprout: "M12 21v-7 M12 15C6 15 3 12 3 7c5 0 9 2 9 8Z M12 12c0-6 4-9 9-9 0 6-4 9-9 9Z",
};

const uiPaths = {
  ...plannerIcons,
  home: "M3 11 12 3l9 8 M5 10v10h5v-6h4v6h5V10",
  building: "M3 21h18 M5 21V3h11v18 M16 9h3v12 M8 7h1m3 0h1 M8 11h1m3 0h1 M9 21v-5h3v5",
  mail: "M3 5h18v14H3z M3 6l9 7 9-7",
  phone: "M7 3H4a1 1 0 0 0-1 1c0 9 8 17 17 17a1 1 0 0 0 1-1v-3l-5-2-2 2a15 15 0 0 1-7-7l2-2-2-5z",
  grid: "M3 4h18v16H3z M3 9h18 M9 9v11 M15 9v11",
  overview: "M3 5h18v14H3z M3 10h18 M9 5v14 M15 5v14",
  shield: "M12 3 4 6v6c0 5 4 8 8 10 4-2 8-5 8-10V6z M8 12l3 3 5-6",
  plus: "M12 5v14 M5 12h14",
  right: "m9 5 7 7-7 7",
  left: "m15 5-7 7 7 7",
  down: "m5 9 7 7 7-7",
  pencil: "m14 5 5 5 M4 20l4-1 13-13-4-4L4 15z",
  lock: "M5 10h14v11H5z M8 10V7a4 4 0 0 1 8 0v3 M12 14v3",
  search: "M20 20l-5-5 M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0",
  filter: "M3 6h18 M6 12h12 M9 18h6",
  x: "M5 5l14 14 M19 5 5 19",
  check: "m4 12 5 5L20 6",
  arrow: "M4 12h15 M14 7l5 5-5 5",
  copy: "M8 8h12v13H8z M16 8V3H3v13h5",
  publish: "m21 3-7 18-4-8-8-4 19-6z M10 13 21 3",
  note: "M4 3h16v12l-6 6H4z M14 21v-6h6 M8 8h8 M8 12h5",
  trash: "M3 6h18 M9 6V3h6v3 M6 6l1 15h10l1-15 M10 10v7 M14 10v7",
  archive: "M3 4h18v5H3z M5 9v11h14V9 M10 13h4",
  refresh: "M20 4v6h-6 M20 10a8 8 0 1 0 0 6",
  unlock: "M5 10h14v11H5z M8 10V7a4 4 0 0 1 8 0 M12 14v3",
  print: "M7 8V3h10v5 M7 17H3V9h18v8h-4 M7 14h10v7H7z M17 11h1",
  download: "M12 3v12 M7 10l5 5 5-5 M4 16v5h16v-5",
  enter: "M13 3h7v18h-7 M3 12h12 M10 7l5 5-5 5",
  exit: "M10 3H4v18h6 M9 12h12 M16 7l5 5-5 5",
  sliders: "M3 6h4m4 0h10 M3 12h10m4 0h4 M3 18h5m4 0h9 M7 4v4 M13 10v4 M8 16v4",
  file: "M5 3h9l5 5v13H5z M14 3v5h5 M8 12h8 M8 16h6",
  history: "M3 4v6h6 M3 10a9 9 0 1 1 0 5 M12 7v5l4 2",
  minus: "M5 12h14",
  grip: "M9 5h.01 M15 5h.01 M9 12h.01 M15 12h.01 M9 19h.01 M15 19h.01",
  full: "M9 3H3v6m12-6h6v6m0 6v6h-6m-6 0H3v-6",
  contract: "M3 9h6V3m6 0v6h6m0 6h-6v6m-6 0v-6H3",
};

export function uiIcon(name) {
  if (!Object.hasOwn(uiPaths, name)) throw new Error("Unknown interface icon");
  return '<svg data-icon="' + name + '" aria-hidden="true" focusable="false" viewBox="0 0 24 24"><path d="' + uiPaths[name] + '"/></svg>';
}

// Only the icon comes from markup. Labels can also contain staff-entered text.
export function setButtonLabel(button, icon, label) {
  button.innerHTML = uiIcon(icon);
  button.append(label);
}
