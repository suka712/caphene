import assert from "node:assert/strict";
import { test } from "node:test";
import { mergeLatest } from "../app/utils/mergeLatest.ts";

const list = (...ids: number[]) => ids.map((id) => ({ id }));
const merge = (known: number[], latest: number[]) => {
  const { messages, restarted } = mergeLatest(list(...known), list(...latest));
  return [messages.map((m) => m.id), restarted];
};

test("the first page is shown as it is", () => {
  assert.deepEqual(merge([], [1, 2, 3]), [[1, 2, 3], true]);
  assert.deepEqual(merge([], []), [[], true]);
});

test("missed messages are filled in, in order and once", () => {
  assert.deepEqual(merge([1, 2, 3], [2, 3, 4, 5]), [[1, 2, 3, 4, 5], false]);
  // 6 arrived live while the page was loading.
  assert.deepEqual(merge([1, 2, 6], [2, 3, 4, 5]), [[1, 2, 3, 4, 5, 6], false]);
  assert.deepEqual(merge([1, 2], [1, 2]), [[1, 2], false]);
});

test("after a long absence the list restarts instead of hiding a gap", () => {
  assert.deepEqual(merge([1, 2], [50, 51]), [[50, 51], true]);
  assert.deepEqual(merge([1, 2, 52], [50, 51]), [[50, 51, 52], true]);
});
