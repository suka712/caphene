import assert from "node:assert/strict";
import { beforeEach, mock, test } from "node:test";
import {
  forgetAllPages,
  forgetPage,
  isFresh,
  loadPage,
} from "../app/utils/pageCache.ts";

beforeEach(() => {
  mock.timers.reset();
  mock.timers.enable({ apis: ["Date"] });
  forgetAllPages();
});

test("a page is fresh until its time is up", async () => {
  assert.equal(isFresh("discover", 1000), false);
  assert.equal(await loadPage("discover", async () => "people"), "people");
  mock.timers.tick(999);
  assert.equal(isFresh("discover", 1000), true);
  assert.equal(isFresh("chat", 1000), false);
  mock.timers.tick(1);
  assert.equal(isFresh("discover", 1000), false);
});

test("a page that failed to load is tried again", async () => {
  await loadPage("chat", async () => "old");
  await assert.rejects(loadPage("chat", () => Promise.reject(new Error())));
  assert.equal(isFresh("chat", 1000), false);
});

test("a change while the data is on the way isn't missed", async () => {
  let answer = (_: string) => {};
  const loading = loadPage("chat", () => new Promise<string>((r) => (answer = r)));
  forgetPage("chat");
  answer("from before the change");
  await loading;
  assert.equal(isFresh("chat", 1000), false);
});
