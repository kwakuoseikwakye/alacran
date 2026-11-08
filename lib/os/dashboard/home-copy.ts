/** Home's greeting. The page renders on the local server, so the server's
 *  clock is the user's own. */
export function greetingFor(hour: number): string {
  if (hour >= 5 && hour < 12) return "Good morning."
  if (hour >= 12 && hour < 18) return "Good afternoon."
  return "Good evening."
}
