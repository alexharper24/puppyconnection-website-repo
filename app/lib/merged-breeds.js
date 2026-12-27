// Two breeds a breeder can still choose that share one page (Alex, 2026-12-20, page-map item 8). The F1b
// Mini Goldendoodle page had the description and no puppies and the Mini Goldendoodle page the puppies and no
// description, so both now build one Mini Goldendoodle page, and the F1b page and its guides redirect there.
// The site build (build/generate.mjs) and the breed alerts (lib/breed-alerts.js) both read this.
export const MERGED_BREEDS = { 'f1b-mini-goldendoodle': 'mini-goldendoodle' };
