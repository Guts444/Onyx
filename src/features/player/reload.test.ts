import assert from "node:assert/strict";
import test from "node:test";
import {
  buildLoadfileArgs,
  nextSessionPosition,
  planMediaReload,
  resolveStatusForCacheState,
} from "./reload.ts";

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

test("transient time-pos null after stream failure preserves last valid session position for manual Reload", () => {
  // Play to 125s -> stream error -> mpv emits time-pos: null -> idle-active: true -> manual Reload
  let sessionPosition: number | null = null;
  sessionPosition = nextSessionPosition(sessionPosition, 123);
  sessionPosition = nextSessionPosition(sessionPosition, 125);
  sessionPosition = nextSessionPosition(sessionPosition, null);
  assert.equal(sessionPosition, 125);

  const plan = planMediaReload({
    kind: "vod",
    position: sessionPosition,
    duration: 800,
    userPaused: false,
    completed: false,
    failed: false,
    waitingForRetry: true,
    idleActive: true,
  });
  assert.deepEqual(plan, { startAt: 125, paused: false });
  assert.deepEqual(
    buildLoadfileArgs("https://example.invalid/movie.mp4", plan),
    ["https://example.invalid/movie.mp4", "replace", -1, "start=125,pause=no"],
  );

  // Legitimate seek back near the beginning updates the session position cleanly.
  sessionPosition = nextSessionPosition(sessionPosition, 3.5);
  assert.equal(sessionPosition, 3.5);
  const afterSeekPlan = planMediaReload({
    kind: "vod",
    position: sessionPosition,
    duration: 800,
    userPaused: false,
    completed: false,
    failed: false,
    waitingForRetry: false,
    idleActive: false,
  });
  assert.deepEqual(afterSeekPlan, { startAt: null, paused: false });
});

test("paused-for-cache=false never claims Playing while still loading, idle, or paused", () => {
  // Paused Reload followed by start-file -> file-loaded -> pause=true -> paused-for-cache=false
  assert.equal(
    resolveStatusForCacheState({
      buffering: false,
      kind: "vod",
      loading: true,
      idleActive: false,
      paused: true,
      hasError: false,
      currentStatus: "Starting playback...",
    }),
    "Starting playback...",
  );

  // Loading unpaused title: ending cache wait alone still cannot prove first frame
  assert.equal(
    resolveStatusForCacheState({
      buffering: false,
      kind: "vod",
      loading: true,
      idleActive: false,
      paused: false,
      hasError: false,
      currentStatus: "Opening stream...",
    }),
    "Opening stream...",
  );

  // Already loaded paused VOD title remains Paused after cache wait clears
  assert.equal(
    resolveStatusForCacheState({
      buffering: false,
      kind: "vod",
      loading: false,
      idleActive: false,
      paused: true,
      hasError: false,
      currentStatus: "Buffering...",
    }),
    "Paused",
  );

  // Already loaded playing VOD / Live titles resume Playing / Playing live stream
  assert.equal(
    resolveStatusForCacheState({
      buffering: false,
      kind: "vod",
      loading: false,
      idleActive: false,
      paused: false,
      hasError: false,
      currentStatus: "Buffering...",
    }),
    "Playing",
  );
  assert.equal(
    resolveStatusForCacheState({
      buffering: false,
      kind: "live",
      loading: false,
      idleActive: false,
      paused: false,
      hasError: false,
      currentStatus: "Buffering...",
    }),
    "Playing live stream",
  );
});
