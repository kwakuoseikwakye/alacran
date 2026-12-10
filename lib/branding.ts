// Brand values in one place — the app, landing page, and packaging all read the
// same name. scripts/package-linux.sh has its own APP_NAME knob (mac packaging
// moved to the separately maintained macOS desktop shell) — keep them in sync.

/**
 * Where new companies are created, under the user's home directory:
 * `~/.alacran/companies/<slug>`. Fixed regardless of ALACRAN_DATA_DIR. Only
 * affects the SUGGESTED path for a new company; registered companies are stored
 * as absolute paths, so nothing already registered moves.
 */
export const COMPANIES_SUBPATH = [".alacran", "companies"] as const
