/**
 * Strips any accidental auth token parameters from shareable URLs while preserving
 * HashRouter navigation paths (e.g. `#/zakat`).
 */
export function sanitizeAuthTokensFromUrl(): void {
  if (typeof window === "undefined" || !window.history?.replaceState) return;

  try {
    const url = new URL(window.location.href);
    const authParamKeys = [
      "access_token",
      "refresh_token",
      "provider_token",
      "token_hash",
      "expires_in",
      "expires_at",
      "type",
      "code",
    ];
    let modified = false;

    for (const key of authParamKeys) {
      if (url.searchParams.has(key)) {
        url.searchParams.delete(key);
        modified = true;
      }
    }

    const rawHash = url.hash || "";
    if (
      rawHash &&
      !rawHash.startsWith("#/") &&
      (rawHash.includes("access_token=") ||
        rawHash.includes("refresh_token=") ||
        rawHash.includes("token_hash="))
    ) {
      url.hash = "#/";
      modified = true;
    }

    if (modified) {
      window.history.replaceState(null, "", url.toString());
    }
  } catch {
    // Ignore malformed URL inspection in non-standard environments
  }
}
