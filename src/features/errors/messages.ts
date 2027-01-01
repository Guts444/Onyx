import { redactCredentials } from "../playlist/redaction.ts";

/**
 * Turns an unknown rejection into a message that is safe to show.
 *
 * Tauri commands return `Result<_, String>`, so `invoke` rejects with a plain
 * string. `error instanceof Error` is therefore false on every command
 * failure, and the real reason is dropped in favour of a generic fallback.
 * Every invoke-backed catch funnels through here instead of pattern-matching
 * the rejection itself.
 *
 * The fallback is reserved for rejections that carry no usable text at all,
 * and every message is redacted before it reaches the UI, because raw reqwest
 * and keyring strings are now visible for the first time.
 */
const OS_KEYRING_LOCKED_MARKER = "Could not access the OS keyring.";

/**
 * Formats an OS keyring rejection without leaking raw credentials or
 * duplicating the retention suffix across nested catch boundaries.
 */
export function formatKeyringFailure(error: unknown, fallback: string): string {
  const raw = typeof error === "string" ? error.trim() : error instanceof Error ? error.message.trim() : "";
  if (raw.startsWith(OS_KEYRING_LOCKED_MARKER)) {
    const suffix = "Existing saved data was kept.";
    return raw.endsWith(suffix) ? raw : `${raw} ${suffix}`;
  }
  return fallback;
}

export function getErrorMessage(error: unknown, fallback: string): string {
  if (error instanceof Error) {
    const message = error.message.trim();
    return message.length > 0 ? redactCredentials(message) : fallback;
  }

  if (typeof error === "string") {
    const message = error.trim();
    return message.length > 0 ? redactCredentials(message) : fallback;
  }

  return fallback;
}
