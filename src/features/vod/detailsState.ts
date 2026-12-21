import type { VodCatalogItem, VodDetails, VodKind } from "../../domain/vod";

export type VodDetailsSynopsisState =
  | { kind: "plot"; text: string }
  | { kind: "loading" }
  | { kind: "error"; message: string }
  | { kind: "empty" };

export interface ResolvedVodDetailsView {
  /** Details matching the currently selected item, or null while switching/loading. */
  activeDetails: VodDetails | null;
  synopsis: VodDetailsSynopsisState;
  canPlay: boolean;
}

/**
 * Resolves details-view state for a selected VOD item so rapidly switching
 * titles can never flash a previous title's details or falsely claim a missing
 * description before the request succeeds.
 */
export function resolveVodDetailsView(params: {
  kind: VodKind;
  selectedItem: Pick<VodCatalogItem, "id" | "plot"> | null;
  details: VodDetails | null;
  loading: boolean;
  error: string | null;
}): ResolvedVodDetailsView {
  const { kind, selectedItem, details, loading, error } = params;
  if (!selectedItem) {
    return {
      activeDetails: null,
      synopsis: { kind: "empty" },
      canPlay: false,
    };
  }

  const activeDetails =
    details !== null && details.id === selectedItem.id && details.kind === kind
      ? details
      : null;

  const availablePlot = normalizePlot(activeDetails?.plot) ?? normalizePlot(selectedItem.plot);

  let synopsis: VodDetailsSynopsisState;
  if (availablePlot !== null) {
    synopsis = { kind: "plot", text: availablePlot };
  } else if (loading) {
    synopsis = { kind: "loading" };
  } else if (error !== null) {
    synopsis = { kind: "error", message: error };
  } else if (activeDetails !== null) {
    synopsis = { kind: "empty" };
  } else {
    synopsis = { kind: "loading" };
  }

  return {
    activeDetails,
    synopsis,
    canPlay: activeDetails !== null,
  };
}

function normalizePlot(value: string | null | undefined): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}
