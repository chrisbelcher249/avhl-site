import assert from "node:assert/strict";
import { teams } from "../data/teams.js";
import { buildTeamRosterAndCap, rosterRules } from "../data/salaryCap.js";
import { computeCapObligations } from "../src/lib/capObligations.js";
import { applyWaiverOutcomes, pendingWaiverPlayerIdsByTeam } from "../src/lib/waivers.js";
import { parseCapSheetLedger, compareCapLedgers } from "../src/lib/capSheetLedger.js";

const teamName = (abbreviation) => {
  const team = teams.find((item) => item.abbreviation === abbreviation);
  assert.ok(team, `Unknown test team ${abbreviation}`);
  return team.name;
};
const basePlayer = {
  id: "0001", name: "John Smith", currentTeam: teamName("DEN"),
  aav: 12_000_000, yearsLeft: 3, role: "Skater", position: "C", overall: 80,
};
const trades = [
  { number: 1, salaryRetention: "F John Smith — ARI retains 50%" },
  { number: 2, salaryRetention: "F John Smith — CHI retains 50% of remaining" },
];

const retained = computeCapObligations([basePlayer], trades, []);
assert.deepEqual(retained.warnings, []);
assert.equal(retained.retainedByTeam.ARI, 6_000_000);
assert.equal(retained.retainedByTeam.CHI, 3_000_000);
assert.equal(retained.retainedByPlayer["0001"].total, 9_000_000);
assert.equal(buildTeamRosterAndCap([basePlayer], teamName("DEN"), { obligations: retained }).payroll, 3_000_000);
assert.equal(buildTeamRosterAndCap([basePlayer], teamName("ARI"), { obligations: retained }).payroll, 6_000_000);
assert.equal(buildTeamRosterAndCap([basePlayer], teamName("DEN"), {
  obligations: retained, ltirPlayerIds: ["0001"],
}).payroll, 0);

// Regression: Trade #303 must charge ND for the retained halves and JAX
// only for the remaining halves. Full contract AAV is unchanged on roster rows.
const trade303Players = [
  { ...basePlayer, id: "0893", name: "Nate Danielson", currentTeam: teamName("JAX"), aav: 4_000_000, yearsLeft: 2 },
  { ...basePlayer, id: "1045", name: "Konsta Helenius", currentTeam: teamName("JAX"), aav: 5_000_000, yearsLeft: 3 },
];
const trade303 = [{
  number: 303,
  salaryRetention: "F Nate Danielson — ND retains 50%; F Konsta Helenius — ND retains 50%",
}];
const trade303Obligations = computeCapObligations(trade303Players, trade303, []);
assert.deepEqual(trade303Obligations.warnings, []);
assert.equal(trade303Obligations.retainedByTeam.ND, 4_500_000);
const jaxTrade303 = buildTeamRosterAndCap(trade303Players, teamName("JAX"), { obligations: trade303Obligations });
const ndTrade303 = buildTeamRosterAndCap(trade303Players, teamName("ND"), { obligations: trade303Obligations });
assert.equal(jaxTrade303.payroll, 4_500_000);
assert.equal(ndTrade303.payroll, 4_500_000);
assert.equal(jaxTrade303.capBreakdown.rosterSalary, 9_000_000);
assert.equal(jaxTrade303.capBreakdown.salaryRetainedByOtherTeams, 4_500_000);
assert.equal(ndTrade303.capBreakdown.retainedSalary, 4_500_000);
const danielson = jaxTrade303.skaters.find((player) => player.id === "0893");
const helenius = jaxTrade303.skaters.find((player) => player.id === "1045");
assert.equal(danielson.aav, 4_000_000);
assert.equal(danielson.capHit, 2_000_000);
assert.equal(danielson.retainedByOtherTeams, 2_000_000);
assert.equal(helenius.aav, 5_000_000);
assert.equal(helenius.capHit, 2_500_000);
assert.equal(helenius.retainedByOtherTeams, 2_500_000);
assert.equal(trade303Players[0].aav, 4_000_000);
assert.equal(trade303Players[1].aav, 5_000_000);

const clearance = { row: 2, team: "DEN", player: "F John Smith", outcome: "Cleared", claimedBy: "" };
const waived = applyWaiverOutcomes([{ ...basePlayer, currentTeam: "UFA" }], [clearance]);
assert.equal(waived.players[0].currentTeam, "UFA");
const released = computeCapObligations(waived.players, trades, [clearance]);
assert.equal(released.deadCapByTeam.DEN, 750_000);
assert.equal(released.retainedByTeam.ARI, 6_000_000);
assert.equal(released.retainedByTeam.CHI, 3_000_000);
assert.equal(buildTeamRosterAndCap(waived.players, teamName("DEN"), { obligations: released }).payroll, 750_000);

const claimRecord = { row: 3, team: "ARI", player: "John Smith", outcome: "Claimed", claimedBy: "DEN" };
const unconfirmedClaim = applyWaiverOutcomes([{ ...basePlayer, currentTeam: teamName("ARI") }], [claimRecord]);
assert.equal(unconfirmedClaim.players[0].currentTeam, teamName("ARI"));
assert.ok(unconfirmedClaim.warnings.some(warning => warning.includes("awaiting a confirmed claim")));
const claimed = applyWaiverOutcomes([basePlayer], [claimRecord]);
assert.equal(claimed.players[0].currentTeam, teamName("DEN"));
assert.equal(computeCapObligations(claimed.players, [], []).deadCapByTeam.ARI || 0, 0);
const malformed = computeCapObligations([basePlayer], [{ number: 3, salaryRetention: "F John Smith — ARI retains 60%" }], []);
assert.equal(malformed.retainedByTeam.ARI || 0, 0);
assert.ok(malformed.warnings.length > 0);

assert.equal(rosterRules.maximumPlayers, 28);
const roster29 = Array.from({ length: 29 }, (_, index) => ({
  ...basePlayer, id: String(index + 1).padStart(4, "0"), name: `Test Player ${index + 1}`,
  aav: 1_000_000,
}));
assert.equal(buildTeamRosterAndCap(roster29, teamName("DEN")).rosterSizeCompliant, false);
assert.equal(buildTeamRosterAndCap(roster29.slice(0, 28), teamName("DEN")).rosterSizeCompliant, true);

// Pending waivers preserve ownership and remove cap/roster obligations.
const fullRoster = roster29.map((player, index) => ({
  ...player, aav: 3_000_000,
  position: index < 18 ? "C" : index < 26 ? "D" : "G",
  role: index < 26 ? "Skater" : "Goalie",
}));
const pendingWaiver = { row: 10, team: "DEN", player: "F Test Player 1", outcome: "On Waivers" };
const pendingIds = pendingWaiverPlayerIdsByTeam(fullRoster, [pendingWaiver]);
assert.deepEqual(pendingIds, { DEN: ["0001"] });
assert.equal(applyWaiverOutcomes(fullRoster, [pendingWaiver]).players[0].currentTeam, teamName("DEN"));
const pendingRoster = buildTeamRosterAndCap(fullRoster, teamName("DEN"), { pendingWaiverPlayerIds: pendingIds.DEN });
assert.equal(pendingRoster.count, 28);
assert.equal(pendingRoster.payroll, 84_000_000);
assert.equal(pendingRoster.rosterSizeCompliant, true);
assert.equal(pendingRoster.compliant, true);
assert.equal(pendingRoster.rosterActionRequired, false);
assert.equal(pendingRoster.waiverPending, true);
assert.equal(pendingRoster.status, "Fully compliant");
assert.equal(pendingRoster.displaySkaters.find(p => p.id === "0001").capHit, 0);
assert.equal(pendingRoster.displaySkaters.find(p => p.id === "0001").aav, 3_000_000);
assert.equal(buildTeamRosterAndCap(fullRoster, teamName("DEN")).rosterActionRequired, true);
const tooMany = [...fullRoster, { ...fullRoster[0], id: "0030", name: "Extra skater" }];
assert.equal(buildTeamRosterAndCap(tooMany, teamName("DEN"), { pendingWaiverPlayerIds: pendingIds.DEN }).rosterActionRequired, true);
const overCapPending = fullRoster.map(player => ({ ...player, aav: 4_000_000 }));
assert.equal(buildTeamRosterAndCap(overCapPending, teamName("DEN"), { pendingWaiverPlayerIds: pendingIds.DEN }).compliant, false);
const overlap = buildTeamRosterAndCap(fullRoster, teamName("DEN"), { pendingWaiverPlayerIds: pendingIds.DEN, ltirPlayerIds: ["0001"] });
assert.equal(overlap.payroll, 84_000_000);
assert.equal(overlap.capBreakdown.ltirRelief, 0);
assert.equal(overlap.capBreakdown.waiverRelief, 3_000_000);
const legacyPending = applyWaiverOutcomes([{ ...fullRoster[0], currentTeam: "Pending UFA" }], [pendingWaiver]).players[0];
assert.equal(legacyPending.currentTeam, teamName("DEN"));
assert.equal(legacyPending.onWaivers, true);
assert.equal(buildTeamRosterAndCap([legacyPending], teamName("DEN")).count, 0);
assert.equal(buildTeamRosterAndCap([legacyPending], teamName("DEN"), { obligations: { retainedByPlayer: { "0001": { total: 1_000_000 } }, retainedByTeam: { DEN: 400_000 } } }).payroll, 400_000);
assert.deepEqual(pendingWaiverPlayerIdsByTeam(fullRoster, [pendingWaiver, { ...pendingWaiver, row: 11, outcome: "Cleared" }]), {});
assert.deepEqual(pendingWaiverPlayerIdsByTeam(fullRoster, [{ ...pendingWaiver, team: "POR" }]), {});
assert.deepEqual(pendingWaiverPlayerIdsByTeam(fullRoster, [{ ...pendingWaiver, submittedAt: "2026-10-01" }]), {});
assert.deepEqual(pendingWaiverPlayerIdsByTeam(fullRoster, [pendingWaiver, pendingWaiver]), { DEN: ["0001"] });
console.log("Pending-waiver ownership, cap relief, roster and LTIR overlap PASS");

// The floor is assessed before LTIR relief, but the $100M ceiling
// and active-roster requirements continue to apply after LTIR.
const ltirRoster = Array.from({ length: 24 }, (_, index) => ({
  ...basePlayer,
  id: String(index + 1).padStart(4, "0"),
  name: `LTIR Test ${index + 1}`,
  position: index < 14 ? "C" : index < 21 ? "D" : "G",
  role: index < 21 ? "Skater" : "Goalie",
  aav: index === 0 ? 8_000_000 : 3_000_000,
}));
const beforeRelief = buildTeamRosterAndCap(ltirRoster, teamName("DEN"));
assert.equal(beforeRelief.payroll, 77_000_000);
assert.equal(beforeRelief.compliant, true);

const ltirOnlyReduction = buildTeamRosterAndCap(ltirRoster, teamName("DEN"), {
  ltirPlayerIds: ["0001"],
});
assert.equal(ltirOnlyReduction.payrollBeforeLtir, 77_000_000);
assert.equal(ltirOnlyReduction.payroll, 69_000_000);
assert.equal(ltirOnlyReduction.effectiveBelowFloor, true);
assert.equal(ltirOnlyReduction.belowFloor, false);
assert.equal(ltirOnlyReduction.ltirFloorException, true);
assert.equal(ltirOnlyReduction.salaryCompliant, true);
assert.equal(ltirOnlyReduction.rosterCompliant, true);
assert.equal(ltirOnlyReduction.compliant, true);
assert.equal(ltirOnlyReduction.floorPosition, 7_000_000);
assert.equal(ltirOnlyReduction.issues.some((issue) => issue.includes("below floor")), false);

const alreadyBelowFloor = ltirRoster.map((player, index) => ({
  ...player, aav: index === 0 ? 8_000_000 : 2_500_000,
}));
const invalidFloor = buildTeamRosterAndCap(alreadyBelowFloor, teamName("DEN"), {
  ltirPlayerIds: ["0001"],
});
assert.equal(invalidFloor.payrollBeforeLtir, 65_500_000);
assert.equal(invalidFloor.payroll, 57_500_000);
assert.equal(invalidFloor.belowFloor, true);
assert.equal(invalidFloor.ltirFloorException, false);
assert.equal(invalidFloor.compliant, false);
assert.ok(invalidFloor.issues.some((issue) => issue.includes("below floor before relief")));

console.log("AVHL cap accounting: retention, double retention, waivers, 28 players, and LTIR-only floor exception PASS");

const csvRow = row => row.map(value => '"' + String(value ?? "").replaceAll('"', '""') + '"').join(",");
const fixture = Array.from({length: 50}, () => Array(22).fill(""));
fixture[0][0] = "Team";
teams.forEach((team,i) => {
  const r = fixture[i+1]; r[0] = team.name; r[4] = team.abbreviation === "DEN" ? 750000 : 0;
  r[5] = team.abbreviation === "ARI" ? 6000000 : team.abbreviation === "CHI" ? 3000000 : 0;
  r[6] = 0;
});
fixture[1][12] = 2026;
Object.assign(fixture[46], {0:"Player ID",7:"Annual dead cap",9:"Waiver row",10:"Player ID",18:"Annual retained",20:"Live credit team",21:"Trade #"});
Object.assign(fixture[47], {0:"0001",1:"John Smith",2:teamName("DEN"),3:3000000,4:2026,5:3,6:"25%",7:750000,8:2028,9:2,
  10:"0001",11:"John Smith",12:teamName("ARI"),13:teamName("CHI"),14:12000000,15:"50%",16:2026,17:3,18:6000000,19:2028,20:"UFA",21:1});
Object.assign(fixture[48], {10:"0001",11:"John Smith",12:teamName("CHI"),13:teamName("DEN"),14:6000000,15:"50%",16:2026,17:3,18:3000000,19:2028,20:"UFA",21:2});
const asCsv = () => fixture.map(csvRow).join("\n");
const sheetLedger = parseCapSheetLedger(asCsv(), waived.players);
assert.deepEqual(sheetLedger.errors, []);
assert.equal(sheetLedger.deadCapByTeam.DEN, 750000);
assert.equal(sheetLedger.retainedByTeam.CHI, 3000000);
assert.equal(compareCapLedgers(sheetLedger, released, waived.players).matched, 40);
// Regression: a missing waiver reference must not erase a valid retention
// event in the other half of the same physical spreadsheet row.
fixture[47][9] = "";
const missingWaiverRef = parseCapSheetLedger(asCsv());
assert.ok(missingWaiverRef.errors.some(e => e.includes("dead-cap snapshot")));
assert.equal(missingWaiverRef.retainedByTeam.ARI, 6000000);
assert.equal(missingWaiverRef.retainedByTeam.CHI, 3000000);
assert.equal(missingWaiverRef.deadCapByTeam.DEN || 0, 0);
fixture[47][9] = 2;
// An expired dead-cap row must not erase an active retention either.
fixture[47][5] = 1; fixture[47][8] = 2026; fixture[1][12] = 2027;
const oldDeadCap = parseCapSheetLedger(asCsv());
assert.equal(oldDeadCap.retainedByTeam.ARI, 6000000);
assert.equal(oldDeadCap.deadCapByTeam.DEN || 0, 0);
fixture[47][5] = 3; fixture[47][8] = 2028; fixture[1][12] = 2026;
fixture[48][14] = 12000000; fixture[48][18] = 6000000;
assert.ok(parseCapSheetLedger(asCsv()).errors.some(e => e.includes("sequential")));
fixture[48] = [...fixture[47]];
assert.ok(parseCapSheetLedger(asCsv()).errors.some(e => e.includes("duplicate")));
console.log("Structured Cap sheet snapshot validation PASS");

// Confirmed re-signing permanently extinguishes a prior release obligation.
fixture[48] = Array(22).fill("");
fixture[47] = Array(22).fill("");
fixture[47][0] = "0001"; fixture[47][1] = "John Smith"; fixture[47][2] = teamName("DEN");
Object.assign(fixture[47], {3:3000000,4:2026,5:3,6:"25%",7:750000,8:2028,9:2});
for (const r of fixture.slice(1,41)) { r[5]=0; r[6]=0; }
const resigned = {...basePlayer, aav:900000, yearsLeft:1, signedContract:{}};
const reSigningLedger = parseCapSheetLedger(asCsv(), [resigned], [], [clearance]);
assert.deepEqual(reSigningLedger.errors, []);
assert.deepEqual(reSigningLedger.warnings, []);
assert.equal(buildTeamRosterAndCap([resigned], teamName("DEN"), {obligations:reSigningLedger}).payroll, 900000);
fixture[47][9] = 3;
assert.ok(parseCapSheetLedger(asCsv(), [resigned], [], [clearance]).errors.length);
fixture[47][9] = 2;
const laterClearance = { ...clearance, row: 4, team: "ARI" };
const laterUfa = { ...basePlayer, currentTeam: "UFA" };
const laterLedger = parseCapSheetLedger(asCsv(), [laterUfa], [], [clearance, laterClearance]);
assert.equal(laterLedger.deadCapByTeam.DEN || 0, 0);
assert.ok(laterLedger.warnings.some(w => w.includes("row 4")));
fixture[47] = Array(22).fill("");
for (const row of fixture.slice(1,41)) row[4] = 0;
const deletedSnapshot = parseCapSheetLedger(asCsv(), [resigned], [], [clearance]);
assert.deepEqual(deletedSnapshot.errors, []);
assert.deepEqual(deletedSnapshot.warnings, []);
assert.ok(parseCapSheetLedger(asCsv(), [laterUfa], [], [clearance]).warnings.length);
assert.equal(applyWaiverOutcomes([resigned], [clearance]).players[0].currentTeam, teamName("DEN"));
console.log("Confirmed signing extinguishes old dead cap; later waiver needs a fresh snapshot PASS");
