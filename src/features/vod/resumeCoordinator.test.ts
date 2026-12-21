import assert from "node:assert/strict";
import test from "node:test";
import {
  canStartVodPlaybackForSection,
  createVodResumeCoordinator,
} from "./resumeCoordinator.ts";

test("leaving the section invalidates an in-flight Resume request even after switching back", () => {
  const cancelled: string[] = [];
  const coordinator = createVodResumeCoordinator((opId) => {
    cancelled.push(opId);
  });

  coordinator.syncContext({ isActive: true, sourceId: "A" });
  const token1 = coordinator.begin("A", "op-1");
  assert.ok(token1);

  // Leave Movies while details fetch is still pending.
  coordinator.syncContext({ isActive: false, sourceId: "A" });
  assert.deepEqual(cancelled, ["op-1"]);
  assert.equal(coordinator.canDispatch(token1, true), false);

  // Switch back to Movies before the old promise settles: stale token still cannot dispatch.
  coordinator.syncContext({ isActive: true, sourceId: "A" });
  assert.equal(coordinator.canDispatch(token1, true), false);
});

test("a newer fast-path Resume invalidates a pending delayed Resume request", () => {
  const cancelled: string[] = [];
  const coordinator = createVodResumeCoordinator((opId) => {
    cancelled.push(opId);
  });

  coordinator.syncContext({ isActive: true, sourceId: "A" });
  const slowMovie1 = coordinator.begin("A", "op-movie-1");
  assert.ok(slowMovie1);

  // User immediately resumes movie 2 on the fast path (calls invalidate before onPlay).
  coordinator.invalidate();
  assert.deepEqual(cancelled, ["op-movie-1"]);
  assert.equal(coordinator.canDispatch(slowMovie1, true), false);
});

test("switching source, selecting a title, or losing streamOrigin prevents stale dispatch", () => {
  const cancelled: string[] = [];
  const coordinator = createVodResumeCoordinator((opId) => {
    cancelled.push(opId);
  });

  coordinator.syncContext({ isActive: true, sourceId: "A" });
  const tokenA = coordinator.begin("A", "op-a");
  assert.ok(tokenA);
  assert.equal(coordinator.canDispatch(tokenA, false), false);

  // Source change cancels and invalidates.
  coordinator.syncContext({ isActive: true, sourceId: "B" });
  assert.deepEqual(cancelled, ["op-a"]);
  assert.equal(coordinator.canDispatch(tokenA, true), false);

  // Switching back to A does not resurrect tokenA.
  coordinator.syncContext({ isActive: true, sourceId: "A" });
  assert.equal(coordinator.canDispatch(tokenA, true), false);
});

test("canStartVodPlaybackForSection blocks stale callbacks from inactive VOD sections", () => {
  assert.equal(canStartVodPlaybackForSection({ activeSection: "movies", itemKind: "movie" }), true);
  assert.equal(canStartVodPlaybackForSection({ activeSection: "live", itemKind: "movie" }), false);
  assert.equal(canStartVodPlaybackForSection({ activeSection: "series", itemKind: "movie" }), false);
  assert.equal(canStartVodPlaybackForSection({ activeSection: "series", itemKind: "episode" }), true);
  assert.equal(canStartVodPlaybackForSection({ activeSection: "movies", itemKind: "episode" }), false);
  assert.equal(canStartVodPlaybackForSection({ activeSection: "live", itemKind: "episode" }), false);
});
