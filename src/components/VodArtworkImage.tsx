import { useState, type ReactNode } from "react";
import { resolveVodArtworkSrc } from "../features/vod/model";

interface VodArtworkImageProps {
  src: string | null | undefined;
  className?: string;
  loading?: "eager" | "lazy";
  fallback: ReactNode;
}

/**
 * Renders VOD poster or episode artwork and falls back cleanly when the image
 * is absent or fails to load. Tracking the failed URL string resets fallback
 * state automatically whenever `src` changes.
 */
export function VodArtworkImage({
  src,
  className,
  loading,
  fallback,
}: VodArtworkImageProps) {
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const resolvedSrc = resolveVodArtworkSrc(src, failedSrc);

  if (!resolvedSrc) {
    return <>{fallback}</>;
  }

  return (
    <img
      className={className}
      src={resolvedSrc}
      alt=""
      loading={loading}
      onError={() => setFailedSrc(resolvedSrc)}
    />
  );
}
