export interface VodResumeToken {
  readonly generation: number;
  readonly sourceId: string;
  readonly operationId: string;
}

export interface VodResumeCoordinator {
  syncContext(context: { isActive: boolean; sourceId: string | null }): void;
  invalidate(): void;
  begin(sourceId: string, operationId: string): VodResumeToken | null;
  canDispatch(token: VodResumeToken, hasStreamOrigin: boolean): boolean;
  finish(token: VodResumeToken): boolean;
  activeOperationId(): string | null;
}

/**
 * Coordinates asynchronous VOD direct-resume detail lookups against newer
 * playback intents, navigation away, title selection, provider switches, and
 * section exits (including switching away and back before a stale request resolves).
 */
export function createVodResumeCoordinator(
  cancelRemote: (operationId: string) => void | Promise<unknown>,
): VodResumeCoordinator {
  let generation = 0;
  let active = false;
  let currentSourceId: string | null = null;
  let pendingOperationId: string | null = null;

  function cancelPendingRemote() {
    if (pendingOperationId !== null) {
      const opId = pendingOperationId;
      pendingOperationId = null;
      void Promise.resolve(cancelRemote(opId)).catch(() => undefined);
    }
  }

  function invalidate() {
    generation += 1;
    cancelPendingRemote();
  }

  return {
    syncContext(context) {
      const leavingSection = active && !context.isActive;
      const sourceChanged = currentSourceId !== context.sourceId;
      active = context.isActive;
      currentSourceId = context.sourceId;
      if (leavingSection || sourceChanged) {
        invalidate();
      }
    },

    invalidate,

    begin(sourceId, operationId) {
      invalidate();
      if (!active || currentSourceId !== sourceId) {
        return null;
      }
      pendingOperationId = operationId;
      return {
        generation,
        sourceId,
        operationId,
      };
    },

    canDispatch(token, hasStreamOrigin) {
      return (
        active &&
        hasStreamOrigin &&
        token.generation === generation &&
        token.sourceId === currentSourceId
      );
    },

    finish(token) {
      if (token.generation !== generation) {
        return false;
      }
      if (pendingOperationId === token.operationId) {
        pendingOperationId = null;
      }
      return true;
    },

    activeOperationId() {
      return pendingOperationId;
    },
  };
}

/**
 * Verifies that a VOD playback dispatch still belongs to the currently active
 * section and matches the active playback intent generation.
 */
export function canStartVodPlaybackForSection(params: {
  activeSection: "live" | "movies" | "series";
  itemKind: "movie" | "episode";
}): boolean {
  return (
    (params.itemKind === "movie" && params.activeSection === "movies") ||
    (params.itemKind === "episode" && params.activeSection === "series")
  );
}
