/**
 * The social media apps on the Apps page, all reached through Composio. `slug` is Composio's own name for the app.
 * What each needs was checked in Composio's docs on 2026-12-23.
 */
export type SocialApp = {
  slug: string
  name: string
  about: string
  /** Composio has no sign-in of its own for it, so the person adds their own developer app to Composio first. */
  ownApp?: true
}

export const SOCIAL_APPS: readonly SocialApp[] = [
  { slug: "instagram", name: "Instagram", about: "Posts, comments and results. Needs a Business or Creator account" },
  { slug: "facebook", name: "Facebook", about: "The Pages you manage. Personal profiles can't be connected" },
  { slug: "linkedin", name: "LinkedIn", about: "Your profile and your company page" },
  { slug: "youtube", name: "YouTube", about: "Your channel, its videos and comments" },
  { slug: "tiktok", name: "TikTok", about: "Your videos and how they do. TikTok may keep posts from other apps private" },
  { slug: "reddit", name: "Reddit", about: "Posts and comments in the communities you follow" },
  { slug: "pinterest", name: "Pinterest", about: "Your boards and pins" },
  { slug: "discordbot", name: "Discord", about: "A bot in the servers you run" },
  { slug: "twitter", name: "X", about: "Posts, replies and mentions. Needs your own X developer app", ownApp: true },
  { slug: "threads", name: "Threads", about: "Posts and replies. Needs your own Meta developer app", ownApp: true },
]

export const SOCIAL_SLUGS: ReadonlySet<string> = new Set(SOCIAL_APPS.map((a) => a.slug))
