import test from "node:test";
import assert from "node:assert/strict";
import { roomPlayers } from "./room-players.ts";

test("players appear once, ordered by the best live route", () => {
  const players = roomPlayers();
  const now = 100_000;
  players.seen("a", "online", now, now);
  players.seen("b", "online", now, now);
  players.seen("b", "local", now, now);
  players.seen("c", "nearby", now, now);
  players.seen("b", "nearby", now, now);
  assert.deepEqual(players.list(now), [
    { id: "b", source: "local" },
    { id: "c", source: "nearby" },
    { id: "a", source: "online" },
  ]);
  players.lost("local");
  assert.deepEqual(players.list(now)[0], { id: "b", source: "nearby" });
  players.lost("online");
  assert.deepEqual(players.list(now), []);
});

test("replays cannot keep a player visible or extend an expired local route", () => {
  const players = roomPlayers();
  players.seen("a", "local", 10_000, 10_000);
  players.seen("a", "online", 32_000, 32_000);
  players.seen("a", "local", 10_000, 41_000);
  players.seen("b", "nearby", 1_000, 41_000);
  assert.deepEqual(players.list(41_000), [{ id: "a", source: "online" }]);
  assert.deepEqual(players.list(63_000), []);
});
