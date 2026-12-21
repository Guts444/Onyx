import assert from "node:assert/strict";
import test from "node:test";
import type { VodDetails } from "../../domain/vod.ts";
import { resolveVodDetailsView } from "./detailsState.ts";

const BATMAN_DETAILS: VodDetails = {
  kind: "movie",
  id: "101",
  title: "The Batman",
  plot: "In his second year of fighting crime, Batman uncovers corruption.",
  cover: null,
  backdrop: null,
  rating: 7.8,
  year: "2022",
  genre: "Crime",
  cast: null,
  director: null,
  durationSecs: 10560,
  containerExtension: "mp4",
  seasons: [],
};

test("keeps available catalog synopsis visible while full details load", () => {
  const view = resolveVodDetailsView({
    kind: "movie",
    selectedItem: { id: "101", plot: "Short catalog plot." },
    details: null,
    loading: true,
    error: null,
  });
  assert.equal(view.activeDetails, null);
  assert.deepEqual(view.synopsis, { kind: "plot", text: "Short catalog plot." });
  assert.equal(view.canPlay, false);
});

test("shows loading placeholder instead of missing description while details are loading", () => {
  const view = resolveVodDetailsView({
    kind: "movie",
    selectedItem: { id: "101", plot: null },
    details: null,
    loading: true,
    error: null,
  });
  assert.deepEqual(view.synopsis, { kind: "loading" });
});

test("reports missing description only after a successful response with no plot", () => {
  const view = resolveVodDetailsView({
    kind: "movie",
    selectedItem: { id: "101", plot: null },
    details: { ...BATMAN_DETAILS, plot: null },
    loading: false,
    error: null,
  });
  assert.ok(view.activeDetails);
  assert.deepEqual(view.synopsis, { kind: "empty" });
  assert.equal(view.canPlay, true);
});

test("shows safe error instead of missing description when details fail", () => {
  const view = resolveVodDetailsView({
    kind: "movie",
    selectedItem: { id: "101", plot: null },
    details: null,
    loading: false,
    error: "The title details could not be loaded.",
  });
  assert.deepEqual(view.synopsis, {
    kind: "error",
    message: "The title details could not be loaded.",
  });
  assert.equal(view.canPlay, false);
});

test("switching titles rapidly never flashes previous title details", () => {
  const view = resolveVodDetailsView({
    kind: "movie",
    selectedItem: { id: "202", plot: null },
    details: BATMAN_DETAILS,
    loading: true,
    error: null,
  });
  assert.equal(view.activeDetails, null);
  assert.deepEqual(view.synopsis, { kind: "loading" });
  assert.equal(view.canPlay, false);
});
