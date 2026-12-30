import assert from "node:assert/strict";
import { getReplayMetadataMap } from "../src/lib/replayStorage.js";
import { replayPresentationForGame } from "../src/lib/replayLinks.js";

process.env.UPSTASH_REDIS_REST_URL = "https://mock-upstash.invalid";
process.env.UPSTASH_REDIS_REST_TOKEN = "unit-test-only";
const hash = "avhl:official-replay-meta:v1";
const commands = [];
const values = {
  1: JSON.stringify({ gameId: 1, savedAt: new Date().toISOString() }),
  2: JSON.stringify({ gameId: 2, savedAt: "2026-01-01T00:00:00Z" }),
  3: JSON.stringify({ gameId: 3, externalUrl: "https://example.com/replay" }),
  4: "malformed",
  5: { gameId: 5, savedAt: new Date().toISOString() },
  6: JSON.stringify({ gameId: 6, savedAt: new Date().toISOString() }),
};
const originalFetch = globalThis.fetch;
const originalError = console.error;
let invalidResponse = false;

try {
  console.error = () => {}; // A deliberately malformed field is tested below.
  globalThis.fetch = async (_url, init) => {
    const [command, key, ...fields] = JSON.parse(init.body);
    assert.equal(key, hash);
    assert.equal(init.cache, "no-store");
    commands.push([command, ...fields]);
    let result;
    if (command === "HGETALL") result = Object.entries(values).flat();
    else if (command === "HMGET") result = invalidResponse ? [] : fields.map((field) => values[field] ?? null);
    else throw new Error("Unexpected Redis command: " + command);
    return { ok: true, json: async () => ({ result }) };
  };

  const complete = await getReplayMetadataMap();
  assert.deepEqual(commands.pop(), ["HGETALL"]);
  assert.deepEqual(Object.keys(complete), ["1", "2", "3", "5", "6"]);

  const subset = await getReplayMetadataMap([5, "1", 1, 2, 3, 4, 99, 0, 1641, null]);
  assert.deepEqual(commands.pop(), ["HMGET", "5", "1", "2", "3", "4", "99"]);
  assert.deepEqual(subset, Object.fromEntries(["1", "2", "3", "5"].map((id) => [id, complete[id]])));
  assert.equal(commands.length, 0);
  assert.deepEqual(await getReplayMetadataMap([]), {});
  assert.deepEqual(await getReplayMetadataMap([0, null, 1641]), {});
  assert.equal(commands.length, 0, "Empty scopes must not call Redis");

  // Same link outcomes for active, expired, external, malformed and missing records.
  for (const id of [1, 2, 3, 4, 5, 99]) {
    const game = { id, date: "2026-12-30", away: "a", home: "b" };
    assert.deepEqual(replayPresentationForGame(game, subset), replayPresentationForGame(game, complete));
  }
  assert.equal(replayPresentationForGame({ id: 2 }, subset).available, false);
  assert.equal(replayPresentationForGame({ id: 1 }, subset).available, true);
  assert.equal(replayPresentationForGame({ id: 3 }, subset).url, "https://example.com/replay");

  // No cross-request cache; newly saved/deleted metadata appears on next read.
  values[1] = JSON.stringify({ gameId: 1, externalUrl: "https://example.com/updated" });
  delete values[5];
  assert.deepEqual(await getReplayMetadataMap([1, 5]), { 1: JSON.parse(values[1]) });
  assert.deepEqual(commands.pop(), ["HMGET", "1", "5"]);

  invalidResponse = true;
  await assert.rejects(getReplayMetadataMap([1]), /invalid metadata response/);
  assert.deepEqual(commands.pop(), ["HMGET", "1"]);
  assert.equal(commands.length, 0);
  console.log("Replay metadata scope, freshness, read-only commands, and presentation tests passed.");
} finally {
  console.error = originalError;
  globalThis.fetch = originalFetch;
}
