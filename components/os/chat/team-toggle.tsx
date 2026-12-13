import { Users } from "lucide-react"

export const TEAM_LABEL = "Build with a team"

/** In the message box: while on, Send hands the message to a team (plan, build, check) instead of the assistant. */
export function TeamToggle({ on, onChange }: { on: boolean; onChange: (on: boolean) => void }) {
  return (
    <button type="button" className="composer-team" aria-pressed={on} aria-label={TEAM_LABEL} title={TEAM_LABEL} onClick={() => onChange(!on)}>
      <Users aria-hidden />
    </button>
  )
}
