import assert from "node:assert/strict";
import { test } from "node:test";
import {
  defaultSessionStart,
  formatDuration,
  formatSessionStart,
} from "../app/utils/sessionTime.ts";

const now = new Date(2026, 11, 31, 13, 10);
const at = (...args: [number, number, number, number, number]) =>
  new Date(...args).toISOString();

test("session starts read naturally, across a year end", () => {
  assert.equal(formatSessionStart(at(2026, 11, 31, 13, 0), now), "Now");
  assert.equal(formatSessionStart(at(2026, 11, 31, 23, 5), now), "Today 23:05");
  assert.equal(formatSessionStart(at(2027, 0, 1, 9, 30), now), "Tomorrow 09:30");
  assert.match(formatSessionStart(at(2027, 0, 5, 14, 0), now), /^Tue,? 5 Jan, 14:00$/);
});

test("durations drop empty parts", () => {
  assert.deepEqual([30, 60, 90].map(formatDuration), ["30m", "1h", "1h 30m"]);
});

test("the suggested start is a half hour, at least 30 minutes away", () => {
  const suggest = (h: number, m: number) =>
    defaultSessionStart(new Date(2026, 11, 31, h, m, 20));
  assert.equal(suggest(13, 0), "2026-12-31T13:30");
  assert.equal(suggest(13, 10), "2026-12-31T14:00");
  assert.equal(suggest(13, 45), "2026-12-31T14:30");
  assert.equal(suggest(23, 20), "2027-01-01T00:00");
});
