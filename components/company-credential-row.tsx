"use client"

import { useState } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetDescription } from "@/components/ui/sheet"
import { saveCompanyCredential } from "@/lib/save-company-credential"
// Type-only: lib/credentials/resolve.ts imports node:fs/promises, and this is a
// "use client" module. `import type` is erased before bundling; a value import
// would drag node:fs into the client bundle and fail the build. Same note as
// McpServer in mcp-servers-sheet.tsx.
import type { CredentialSource } from "@/lib/credentials/resolve"

/** Says where the key comes from, so an inherited one is never silent. */
export function rowSummary(source: CredentialSource): string {
  if (source === "company") return "This company has its own"
  if (source === "machine") return "Using the one on this computer"
  return "Not connected yet"
}

/**
 * One service, two options: the machine's credential, or this company's own.
 *
 * **It never shows a key, and it never takes one from scratch.** The only
 * value that reaches the DOM is `source` — three words about WHERE the
 * credential came from. Typing a company's own key is a deliberate second
 * step behind the sheet, and choosing "This computer's" saves the empty
 * string, which is how save-company-credential-impl.ts deletes the line.
 */
export function CompanyCredentialRow({
  agentId,
  label,
  credentialKey,
  source,
  removeOnly = false,
}: {
  agentId: string
  label: string
  credentialKey: string
  /** Resolved server-side by resolveCredential. Never the value itself. */
  source: CredentialSource
  /** A saved key the app no longer uses: the one thing left to do is remove it. */
  removeOnly?: boolean
}) {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [value, setValue] = useState("")
  const [pending, setPending] = useState(false)
  const [message, setMessage] = useState<string | null>(null)

  // "unset" has no option of its own: the company is still inheriting, there
  // is just nothing to inherit. The caption below says which it is.
  const selected = source === "company" ? "company" : "machine"

  async function selectMachineDefault() {
    setPending(true)
    setMessage(null)
    // An EMPTY value deletes the key — that is how a company returns to the
    // machine default (Task 4's saveCompanyCredentialImpl).
    const result = await saveCompanyCredential(agentId, credentialKey, "")
    setPending(false)
    if (result.ok) router.refresh()
    else setMessage(result.message)
  }

  async function saveOwn() {
    setPending(true)
    setMessage(null)
    const result = await saveCompanyCredential(agentId, credentialKey, value.trim())
    setPending(false)
    if (!result.ok) {
      setMessage(result.message)
      return
    }
    // Cleared immediately: the typed key has no reason to sit in component
    // state after the write, and the sheet reopens empty rather than
    // redisplaying anything.
    setValue("")
    setOpen(false)
    router.refresh()
  }

  if (removeOnly) {
    return (
      <div className="space-y-1">
        <Button size="sm" variant="outline" disabled={pending} onClick={() => void selectMachineDefault()}>
          {pending ? "Removing…" : "Remove key"}
        </Button>
        {message && <p className="text-xs text-destructive">{message}</p>}
      </div>
    )
  }

  return (
    <div className="space-y-1">
      <select
        aria-label={`${label} account`}
        value={selected}
        disabled={pending}
        onChange={(e) => {
          if (e.target.value === "company") setOpen(true)
          else void selectMachineDefault()
        }}
        className="flex h-9 w-full min-w-0 rounded-md border border-os-border bg-os-surface px-3 py-1 text-xs text-os-text shadow-xs transition-colors outline-none focus-visible:border-os-accent focus-visible:ring-1 focus-visible:ring-os-accent disabled:pointer-events-none disabled:cursor-not-allowed disabled:opacity-50"
      >
        <option value="machine" className="bg-os-surface text-os-text">
          This computer&apos;s
        </option>
        <option value="company" className="bg-os-surface text-os-text">
          This company&apos;s own
        </option>
      </select>
      <p className="text-xs text-muted-foreground">{pending ? "Saving…" : rowSummary(source)}</p>
      {source === "unset" && (
        <Link
          href="/system/connectors"
          className="text-primary text-xs underline-offset-4 hover:underline"
        >
          Connect it in Apps
        </Link>
      )}
      {message && <p className="text-xs text-destructive">{message}</p>}

      <Sheet open={open} onOpenChange={setOpen}>
        <SheetContent className="w-full sm:max-w-xl">
          <SheetHeader>
            <SheetTitle>Give this company its own {label} key</SheetTitle>
            <SheetDescription>
              It is saved in this company&apos;s own folder, readable only by you, and never committed —
              so it does not travel with a backup. Leave this and pick &quot;This computer&apos;s&quot; to go back
              to the one set up on this computer.
            </SheetDescription>
          </SheetHeader>
          <div className="space-y-3 px-4 pb-4 text-sm">
            <label className="text-muted-foreground block space-y-1 text-xs">
              <span>{credentialKey}</span>
              <Input
                type="password"
                autoComplete="off"
                value={value}
                onChange={(e) => setValue(e.target.value)}
                placeholder={`Paste this company's ${label} key`}
              />
            </label>
            <Button size="sm" disabled={pending || !value.trim()} onClick={() => void saveOwn()}>
              {pending ? "Saving…" : "Save"}
            </Button>
            {message && <p className="text-destructive text-xs">{message}</p>}
          </div>
        </SheetContent>
      </Sheet>
    </div>
  )
}
