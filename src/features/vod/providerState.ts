export interface VodProviderPlaybackState {
  canPlay: boolean;
  canRetryConnection: boolean;
  bannerMessage: string | null;
  disabledReason: string | null;
}

/**
 * Resolves VOD playback readiness and connection error copy independently of
 * individual catalog category errors so local library views stay usable while
 * playback actions explain why they are disabled and offer an in-place Retry.
 */
export function resolveVodProviderPlaybackState(params: {
  streamOrigin: string | null;
  loadingCategories: boolean;
  providerError: string | null;
  providerName: string;
}): VodProviderPlaybackState {
  const { streamOrigin, loadingCategories, providerError, providerName } = params;
  const hasOrigin = typeof streamOrigin === "string" && streamOrigin.trim().length > 0;

  if (hasOrigin) {
    return {
      canPlay: true,
      canRetryConnection: false,
      bannerMessage: null,
      disabledReason: null,
    };
  }

  if (providerError) {
    return {
      canPlay: false,
      canRetryConnection: !loadingCategories,
      bannerMessage: `Could not connect to ${providerName}: ${providerError} Local library views stay available, but playback needs a live provider connection.`,
      disabledReason: `Playback is unavailable until Onyx reconnects to ${providerName}.`,
    };
  }

  return {
    canPlay: false,
    canRetryConnection: false,
    bannerMessage: null,
    disabledReason: `Connecting to ${providerName}… Playback unlocks once the provider responds.`,
  };
}
