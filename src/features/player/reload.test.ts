import assert from "node:assert/strict";
import test from "node:test";
import { buildLoadfileArgs, planMediaReload } from "./reload.ts";

test("playing VOD title reopens playing at its valid resume position", () => {
  const plan = planMediaReload({
    kind: "vod",
    position: 45,
    duration: 120,
    userPaused: false,
    completed: false,
    failed: false,
    waitingForRetry: false,
    idleActive: false,
  });
  assert.deepEqual(plan, { startAt: 45, paused: false });
  assert.deepEqual(
    buildLoadfileArgs("http://127.0.0.1:4318/movie/u/p/101.mp4", plan),
    ["http://127.0.0.1:4318/movie/u/p/101.mp4", "replace", -1, "start=45,pause=no"],
  );
});

test("intentionally paused VOD title stays paused on mid-title reload with resume position preserved", () => {
  const plan = planMediaReload({
    kind: "vod",
    position: 62.7,
    duration: 180,
    userPaused: true,
    completed: false,
    failed: false,
    waitingForRetry: false,
    idleActive: false,
  });
  assert.deepEqual(plan, { startAt: 62, paused: true });
  assert.deepEqual(
    buildLoadfileArgs("http://127.0.0.1:4318/series/u/p/202.mp4", plan),
    ["http://127.0.0.1:4318/series/u/p/202.mp4", "replace", -1, "start=62,pause=yes"],
  );
});

test("completed VOD title restarts from the beginning and plays even if keep-open paused mpv", () => {
  const plan = planMediaReload({
    kind: "vod",
    position: 84,
    duration: 120,
    userPaused: true,
    completed: true,
    failed: false,
    waitingForRetry: false,
    idleActive: true,
  });
  assert.deepEqual(plan, { startAt: null, paused: false });
  assert.deepEqual(
    buildLoadfileArgs("http://127.0.0.1:4318/movie/u/p/102.mp4", plan),
    ["http://127.0.0.1:4318/movie/u/p/102.mp4", "replace", -1, "pause=no"],
  );
});

test("failed or retrying VOD title plays again and preserves valid resume position", () => {
  const failedPlan = planMediaReload({
    kind: "vod",
    position: 35,
    duration: 120,
    userPaused: true,
    completed: false,
    failed: true,
    waitingForRetry: false,
    idleActive: true,
  });
  assert.deepEqual(failedPlan, { startAt: 35, paused: false });

  const waitingPlan = planMediaReload({
    kind: "vod",
    position: 4,
    duration: 120,
    userPaused: false,
    completed: false,
    failed: false,
    waitingForRetry: true,
    idleActive: false,
  });
  assert.deepEqual(waitingPlan, { startAt: null, paused: false });
});

test("live reload always plays unpaused without a start offset", () => {
  const plan = planMediaReload({
    kind: "live",
    position: 50,
    duration: 120,
    userPaused: true,
    completed: false,
    failed: false,
    waitingForRetry: false,
    idleActive: false,
  });
  assert.deepEqual(plan, { startAt: null, paused: false });
  assert.deepEqual(
    buildLoadfileArgs("http://127.0.0.1:4318/ts/live", plan),
    ["http://127.0.0.1:4318/ts/live", "replace", -1, "pause=no"],
  );
});
