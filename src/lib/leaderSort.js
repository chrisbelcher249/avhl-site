const rules = {
  points: ["skater", "Points", "goals", "assists"],
  goals: ["skater", "Goals", "points", "shots"],
  assists: ["skater", "Assists", "points", "goals"],
  savePct: ["goalie", "Save percentage", "saves", "gp"],
  gaa: ["goalie", "Goals-against average", "gp", "saves"],
  shutouts: ["goalie", "Shutouts", "saves"],
};

export function leaderLabel(type, key) {
  return typeof key === "string" && Object.hasOwn(rules, key) && rules[key][0] === type ? rules[key][1] : null;
}

export function compareLeaders(key, a, b, direction = key === "gaa" ? "asc" : "desc") {
  const [type, , ...ties] = rules[key];
  if (type === "goalie") {
    const used = row => Number(row.gp > 0 && row.toi > 0);
    const eligibility = used(b) - used(a);
    if (eligibility) return eligibility;
  }
  const primary = a[key] - b[key];
  if (primary) return direction === "asc" ? primary : -primary;
  for (const field of ties) {
    const diff = b[field] - a[field];
    if (diff) return diff;
  }
  return a.name.localeCompare(b.name);
}
