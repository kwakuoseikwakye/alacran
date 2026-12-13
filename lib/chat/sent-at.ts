/**
 * When a message was sent, as the chat shows it under the message: the time for today ("9:41 PM"), the date and
 * time before that ("Dec 12, 9:41 PM"), and the year too once it isn't this one. Empty for a stamp that doesn't parse.
 * `locale` is the browser's unless a test pins it.
 */
export function sentAt(iso: string, now: Date = new Date(), locale?: string): string {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ""
  const time = d.toLocaleTimeString(locale, { hour: "numeric", minute: "2-digit" })
  if (d.toDateString() === now.toDateString()) return time
  const date = d.toLocaleDateString(locale, { month: "short", day: "numeric", ...(d.getFullYear() === now.getFullYear() ? {} : { year: "numeric" }) })
  return `${date}, ${time}`
}
