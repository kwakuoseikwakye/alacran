/** HH:MM, 24-hour, in the server's local time; "" when `at` isn't a date. */
export function answerTime(at: string): string {
  const d = new Date(at)
  if (Number.isNaN(d.getTime())) return ""
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`
}
