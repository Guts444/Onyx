import assert from "node:assert/strict";
import test from "node:test";
import { resolveVodProviderPlaybackState } from "./providerState.ts";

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
