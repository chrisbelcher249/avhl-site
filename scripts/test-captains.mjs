import assert from "node:assert/strict";
import { teamCaptains } from "../src/lib/captains.js";
const players = [
  { id: "0099", name: "Sebastian Aho", currentTeam: "Raleigh Wildcats" },
  { id: "1175", name: "Sebastian Aho", currentTeam: "Brooklyn Bulldogs" },
  { id: "0001", name: "J.T. Miller", currentTeam: "Raleigh Wildcats" },
];
const lookup = (...captainNames) => teamCaptains({ abbreviation: "RAL", captainNames }, players);
assert.deepEqual(lookup("Sebastian Aho","JT Miller","J.T. Miller").map(p=>p.id), ["0099","0001"]);
assert.equal(lookup("", "", "Sebastian Aho")[0].letter, "A");
assert.deepEqual(lookup("Former player"), []);
players[1].currentTeam = "Raleigh Wildcats";
assert.deepEqual(lookup("Sebastian Aho"), []);
assert.deepEqual(teamCaptains(null, players), []);
