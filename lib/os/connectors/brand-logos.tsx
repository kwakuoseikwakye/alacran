import { BRAND_ICONS } from "@/lib/brand-icons"

const BRAND_KEY_MAP: Record<string, string> = {
  "claude-code": "claude",
  "antigravity": "google-antigravity",
  "google": "google",
  "beeper": "beeper",
  "kiro": "kiro",
  "kimi": "kimi",
  "gmail": "gmail",
  "googlecalendar": "googlecalendar",
  "googledrive": "googledrive",
  "googlesheets": "googlesheets",
  "googledocs": "googledocs",
  "whatsapp": "whatsapp",
  "telegram": "telegram",
  "signal": "signal",
  "discord": "discord",
  "figma": "figma",
  "vercel": "vercel",
}

const LETTERMARK: Record<string, string> = {
  salesforce: "#00A1E0",
  ledger: "#4A6CF7",
  attio: "#4A6CF7",
  zernio: "#6E56CF",
  arcads: "#FF6A3D",
  fanbasis: "#22C55E",
  pava: "#A855F7",
  manychat: "#0084FF",
  beehiiv: "#FFC864",
  openai: "#10A37F",
  plaid: "#000000",
  onedrive: "#0078D4",
  outlook: "#0078D4",
  canva: "#00C4CC",
  gohighlevel: "#2A9D8F",
  postly: "#6E56CF",
  adsmith: "#FF6A3D",
  paykit: "#22C55E",
  trakyo: "#EAB308",
  webinarjam: "#2563EB",
  flexpay: "#A855F7",
  dmflow: "#0084FF",
  skool: "#E4573D",
  linear: "#5E6AD2",
  jira: "#0052CC",
  airtable: "#FCB400",
  anthropic: "#D97706",
  sentry: "#362D59",
  vercel: "#000000",
  // Their marks aren't in the Simple Icons set this app ships (real marks only), so they get a lettermark.
  slack: "#E01E5A",
  stripe: "#635BFF",
  gbrain: "#3df08c",
}

export function BrandLogo({
  slug,
  name,
  size = 40,
}: {
  slug: string
  name: string
  size?: number
}) {
  const radius = Math.round(size * 0.28)
  const glyph = Math.round(size * 0.56)

  const brandKey = (BRAND_KEY_MAP[slug] ?? slug) as keyof typeof BRAND_ICONS
  const brandIcon = (BRAND_ICONS[brandKey] as import("@/lib/brand-icons").BrandIconData | undefined)
  if (brandIcon) {
    return (
      <span
        className="grid shrink-0 place-items-center"
        style={{
          width: size,
          height: size,
          borderRadius: radius,
          background: `color-mix(in srgb, ${brandIcon.hex} 16%, transparent)`,
        }}
      >
        <svg width={glyph} height={glyph} viewBox="0 0 24 24" aria-hidden="true">
          <path d={brandIcon.path} fill={brandIcon.onDark} fillRule={brandIcon.fillRule} />
        </svg>
      </span>
    )
  }

  // lettermark
  const brand = LETTERMARK[slug] ?? "#3df08c"
  const initial = (name || slug).trim().charAt(0).toUpperCase() || "?"

  return (
    <span
      className="grid shrink-0 place-items-center font-bold"
      style={{
        width: size,
        height: size,
        borderRadius: radius,
        background: `color-mix(in srgb, ${brand} 20%, transparent)`,
        color: brand,
        fontSize: Math.round(size * 0.42),
      }}
      aria-hidden="true"
    >
      {initial}
    </span>
  )
}
