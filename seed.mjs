import { templates, roles, initialLedger } from "./public/core.js";
// Early publication formats relied on this directory instead of storing names.
const originalTeam = [
    "Amelia Hart|Theo Ellis|Nina Patel|Oscar Reed|Maya Collins|Evan Shaw|Isla Brooks|Leon Grant",
    "Freya Kent|Lewis Morgan|Zara Finch|Ruby Palmer|Jonah Moss|Iris Foster|Aidan Park|Tara Singh",
    "Etta Green|Owen Cook|Layla Woods|Finn Marsh|Cleo Lane|Adam Page|Aria Ford|Joel Price|Milo Hill|Niamh West|Ezra Cole|Lena Gray|Rory Stone|Elsie King|Kian Webb|Nora Pike|Tom Bell|Zoe Cross|Caleb Wise|Grace Vale|Eli Watts|Sana Birch|Hugo Roy|Mei Blake|Daisy Field|Jude Hayes|Mia Scott|Aaron Snow|Asha Quinn|Max Poole|Tess Duke|Kai Boyd|Lola Dean|Jake Flint|Leah North|Ben Lake|Reya Fox|Seth Mills|Anya Dunn|Otis Lowe|Faye Nash|Ivo Ross",
    "Alba Lennox|Micah Rowe",
    "Fern Dale",
    "Ellis Crane",
    "Sol Perry",
    "Mae Archer",
    "Ari Linden",
  ];
const freshTeam = [
  "Orla Fenwick|Jamie Calder|Mina Ashby|Rhys Farrow|Leila Ashmore|Kit Danvers|Tamsin Bellamy|Noel Darby",
  "Imani Selby|Carys Merritt|Hamza Ridley|Bonnie Kershaw|Reuben Tully|Elin Wren|Dev Mathur|Flora Hadley",
  "Saskia Barton|Jasper Hume|Priya Nairn|Ellery Beck|Rosa Alden|Myles Dacre|Safiya Renn|Euan Holtby|Dara Heath|Livia Gorse|Idris Keane|Martha Sayer|Ari Whitby|Pippa Sorrell|Jonas Burley|Zain Dudley|Polly Winslow|Cameron Dove|Nyah Bristow|Vik Shahani|Willa Penn|Rowena Ingle|Dexter Cairn|Aoife Radnor|Mabel Huxley|Zola Merton|Arun Selwyn|Esther Bray|Jess Averill|Morgan Hawley|Mair Gillan|Kemi Wardell|Harriet Larkin|Shay Colwyn|Teagan Rouse|Arielle Lowry|Hana Morley|Roman Fenn|Nell Carver|Eden Luscombe|Aled Thorne|Dylan Elwick",
  "Nico Carrick|Sadie Anson",
  "Lara Milner",
  "Felix Barlow",
  "Ellis Doran",
  "Jaya Lennard",
  "Ruth Halden"
];

function teamDirectory(names) {
  return names.flatMap((group, index) =>
    group.split("|").map((name) => ({ name, role: roles[index], eligible: true })),
  ).map((person, index) => ({
    id: "MH" + String(index + 1).padStart(3, "0"),
    ...person,
  }));
}

export function originalDirectory() {
  return teamDirectory(originalTeam);
}

export function seed(people = teamDirectory(freshTeam)) {
  const shifts = [], sessions = [], minima = fixtureStaffingTargets();
  const pools = roles.map((role) =>
    people.filter((person) => person.role === role).map((person) => person.id),
  );
  function add(day, person, kind, mod = {}) {
    const [s, e, c] = templates[kind];
    shifts.push({
      id: "s" + (shifts.length + 1),
      day,
      person,
      kind,
      parts: [[s, e]],
      credit: c,
      reason: "",
      status: "Confirmed",
      rev: 1,
      ...mod,
    });
  }
  for (let day = -1; day < 35; day++) {
    const idx = (day + 42) % 7;
    for (let r = 0; r < 2; r++) {
      const p = pools[r];
      if (day >= 0 && r === 1) add(day, p[(idx + 1) % 5], "Long day");
      if (day >= 0) {
        if (idx % 3 === 0 && !(day === 3 && r === 0))
          add(day, p[idx % 5], "Long day");
        else {
          add(day, p[idx % 5], "Early");
          add(
            day,
            p[(idx + 2) % 5],
            "Late",
            day === 3 && r === 0
              ? {
                  parts: [[840, 1050]],
                  credit: 210,
                  reason: "Fictional partial shift for cover review.",
                }
              : {},
          );
        }
      }
      add(day, p[5 + ((day + 42) % 3)], "Night");
    }
    const supp = pools[2],
      offset = (day + 42) * 9;
    if (day >= 0) {
      for (let j = 0; j < 3; j++) add(day, supp[(offset + j) % 36], "Long day");
      for (let j = 3; j < 12; j++) add(day, supp[(offset + j) % 36], "Early");
      for (let j = 12; j < 20; j++) add(day, supp[(offset + j) % 36], "Late");
    }
    for (let j = 0; j < 5; j++)
      add(day, supp[36 + (((day + 42) * 3 + j) % 6)], "Night");
  }
  const booked = new Set(
    shifts
      .filter((a) => a.day === 2 || (a.day === 1 && a.kind === "Night"))
      .map((a) => a.person),
  );
  const attendees = [pools[0][1], ...pools[2].slice(0, 36)]
    .filter((id) => !booked.has(id))
    .slice(0, 4);
  sessions.push({
    id: "TR-A",
    title: "Moving and handling",
    day: 2,
    start: 540,
    end: 750,
    credit: 210,
    people: attendees,
  });
  for (let day = 0; day < 35; day++) {
    for (let r = 3; r < roles.length; r++) {
      if (r !== 3 && day % 7 >= 5) continue;
      const person = pools[r][r === 3 && day % 7 >= 4 ? 1 : 0];
      add(day, person, "Custom", {
        id: "anc-" + r + "-" + day,
        parts: [[480, 960]],
        credit: 480,
      });
    }
  }
  const d = { people, shifts, sessions, minima };
  return { ...d, ledger: initialLedger(d) };
}

function fixtureStaffingTargets() {
  const minima = [];
  for (let i = 0; i < 3; i++)
    for (const [name, start, end, need] of [
      ["Early", ...templates.Early.slice(0,2), 12],
      ["Late", ...templates.Late.slice(0,2), 11],
      ["Night", ...templates.Night.slice(0,2), 5],
    ])
      minima.push({
        role: roles[i],
        name,
        start,
        end,
        need: i === 2 ? need : i === 1 && name !== "Night" ? 2 : 1,
      });
  minima.push({ role: "Chef", name: "Daily", start: 0, end: 1440, need: 1 });
  return minima;
}

export function emptyRota() {
  const rota = { people: [], shifts: [], sessions: [], minima: [] };
  return { ...rota, ledger: initialLedger(rota) };
}

// A fresh working planner with a fictional staff directory and no allocated shifts.
export function demoRota() {
  const counts = [6, 6, 31, 2, 1, 1, 1, 1, 1];
  const people = teamDirectory(freshTeam.map((group,i) => group.split("|").slice(0,counts[i]).join("|")));
  const rota = { people, shifts: [], sessions: [], minima: [] };
  const ledger = initialLedger(rota);
  people.forEach((person,i) => {
    ledger.contracts[person.id] = [35,28,36,30,24,21][i%6]*60;
    ledger.profiles[person.id] = {payRef:"DEMO-"+person.id, email:person.name.toLowerCase().replace(/ /g,".")+"@example.invalid",
      sex:["Female","Male","Female","Not recorded","Male"][i%5]};
  });
  return {...rota,ledger};
}
