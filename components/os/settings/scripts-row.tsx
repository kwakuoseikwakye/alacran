"use client"

import { useState } from "react"
import { CommandLine } from "@/components/copy-button"
import { Row } from "@/components/settings-sections"
import { Switch } from "@/components/ui/switch"
import { setScriptAccess } from "@/lib/scripting/access-actions"
import { SCRIPT_COMMAND } from "@/lib/scripting/command"

/** Preferences, Advanced: turns the `alacran-chat` command on and off. */
export function ScriptsRow({ initial }: { initial: boolean }) {
  const [on, setOn] = useState(initial)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  return (
    <>
      <Row
        title="Scripts can open chats"
        description="Adds a command that opens chats, writes in them and reads the answers, for your own scripts on this computer. While it is on, any program running as you can use it. It works while Alacrán is open."
      >
        <Switch
          checked={on}
          disabled={busy}
          onCheckedChange={async (checked) => {
            setBusy(true)
            setProblem(null)
            const res = await setScriptAccess(checked).catch(() => ({ ok: false as const, message: "That couldn't be saved. Try again." }))
            if (res.ok) setOn(checked)
            else setProblem(res.message)
            setBusy(false)
          }}
          aria-label="Scripts can open chats"
        />
      </Row>
      {problem && (
        <p role="status" className="text-xs text-destructive">
          {problem}
        </p>
      )}
      {on && <CommandLine command={`~/.local/bin/${SCRIPT_COMMAND} help`} />}
    </>
  )
}
