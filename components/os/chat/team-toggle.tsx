import { Users } from "lucide-react"
import { Tip } from "@/components/os/tip"

export const TEAM_LABEL = "Build with a team"

/** In the message box: while on, Send hands the message to a team (plan, build, check) instead of the assistant. */
export function TeamToggle({ on, onChange }: { on: boolean; onChange: (on: boolean) => void }) {
  return (
    <Tip text={on ? "Team is on: your message goes to a team that plans, builds and checks it. Click to turn it off" : "Build with a team: your message goes to a team that plans, builds and checks it, not one assistant"}>
      <button type="button" className="composer-team" aria-pressed={on} aria-label={TEAM_LABEL} onClick={() => onChange(!on)}>
        <Users aria-hidden />
      </button>
    </Tip>
  )
}
