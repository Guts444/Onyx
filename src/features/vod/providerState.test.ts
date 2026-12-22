import assert from "node:assert/strict";
import test from "node:test";
import {
  resolveVodProviderPlaybackState,
  resolveVodSidebarEmptyGroupsState,
} from "./providerState.ts";

test("disables playback with connecting explanation before streamOrigin arrives", () => {
  const state = resolveVodProviderPlaybackState({
    streamOrigin: null,
    loadingCategories: true,
    providerError: null,
    providerName: "Provider A",
  });
  assert.equal(state.canPlay, false);
  assert.equal(state.canRetryConnection, false);
  assert.equal(state.bannerMessage, null);
  assert.match(state.disabledReason ?? "", /Connecting to Provider A/);
});

test("surfaces safe error banner, Retry availability, and disabled reason when provider connection fails", () => {
  const failed = resolveVodProviderPlaybackState({
    streamOrigin: null,
    loadingCategories: false,
    providerError: "Test provider temporarily offline",
    providerName: "Provider A",
  });
  assert.equal(failed.canPlay, false);
  assert.equal(failed.canRetryConnection, true);
  assert.match(failed.bannerMessage ?? "", /Test provider temporarily offline/);
  assert.match(failed.disabledReason ?? "", /reconnects to Provider A/i);

  // While retry is in flight, button disables retry to prevent duplicate clicks.
  const retrying = resolveVodProviderPlaybackState({
    streamOrigin: null,
    loadingCategories: true,
    providerError: "Test provider temporarily offline",
    providerName: "Provider A",
  });
  assert.equal(retrying.canPlay, false);
  assert.equal(retrying.canRetryConnection, false);
});

test("enables playback and clears errors once provider retry resolves streamOrigin", () => {
  const recovered = resolveVodProviderPlaybackState({
    streamOrigin: "https://stream.example.invalid",
    loadingCategories: false,
    providerError: null,
    providerName: "Provider A",
  });
  assert.equal(recovered.canPlay, true);
  assert.equal(recovered.canRetryConnection, false);
  assert.equal(recovered.bannerMessage, null);
  assert.equal(recovered.disabledReason, null);
});

test("sidebar empty-group state suppresses Settings hint during provider errors and distinguishes hidden groups", () => {
  const errorState = resolveVodSidebarEmptyGroupsState({
    providerError: "Provider returned HTTP 404.",
    totalCategoryCount: 0,
  });
  assert.equal(errorState.kind, "provider-error");
  assert.doesNotMatch(errorState.description, /Settings/i);
  assert.match(errorState.description, /Retry connection/i);

  const hiddenState = resolveVodSidebarEmptyGroupsState({
    providerError: null,
    totalCategoryCount: 5,
  });
  assert.equal(hiddenState.kind, "all-hidden");
  assert.match(hiddenState.description, /Settings/i);

  const emptyState = resolveVodSidebarEmptyGroupsState({
    providerError: null,
    totalCategoryCount: 0,
  });
  assert.equal(emptyState.kind, "empty-catalog");
  assert.doesNotMatch(emptyState.description, /Settings/i);
});
