import {roles} from "./core.js";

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

export function teamDirectory(names) {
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
