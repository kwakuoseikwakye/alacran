"use client"

import { useContext, useEffect, useId, useRef, useState, type RefObject } from "react"
import { useRouter } from "next/navigation"
import { Ban, SlidersHorizontal } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { getChatSetup, saveChatSetup } from "@/lib/chat/meta-actions"
import { CHAT_ICON_IDS, INSTRUCTION_MAX, type ChatFocus } from "@/lib/chat/profile"
import type { ChatSetupInput, ChatSetupOption } from "@/lib/chat/setup"
import { draftKey } from "@/lib/chat/thread"
import { AiMenuContext } from "./agent-picker"
import { CHAT_ICONS } from "./chat-icon"
import { Tip } from "@/components/os/tip"

/**
 * "Set up this chat": a chat's name, icon, focus and standing instruction, so it feels like a bot (owner, 2026-12-14).
 * One dialog, opened from the chat's header and from its row in the sidebar. Its agent and model are the header's picker.
 * In both modes, under the assistant's chat exception in AGENTS.md. App data only: nothing here touches a company folder.
 */
type Options = { departments: ChatSetupOption[]; skills: ChatSetupOption[] }
const FAILED = "That didn't go through. Try again in a moment."

/** The select's value for a focus; "" (Anything) for none, or for one the company no longer has. */
export const focusValue = (focus: ChatFocus | null, o: Options) =>
  focus && (focus.kind === "skill" ? o.skills : o.departments).some((x) => x.id === focus.id) ? `${focus.kind}:${focus.id}` : ""

export function focusFrom(value: string): ChatFocus | null {
  const at = value.indexOf(":")
  return at === -1 ? null : { kind: value.slice(0, at) as ChatFocus["kind"], id: value.slice(at + 1) }
}

export function ChatSetupFields({ value, options, disabled, onChange }: { value: ChatSetupInput; options: Options; disabled: boolean; onChange: (next: ChatSetupInput) => void }) {
  const id = useId()
  const set = (part: Partial<ChatSetupInput>) => onChange({ ...value, ...part })
  return (
    <fieldset disabled={disabled} className="chat-setup-fields">
      <div className="chat-setup-field">
        <label htmlFor={`${id}-name`}>Name</label>
        <Input id={`${id}-name`} value={value.title} onChange={(e) => set({ title: e.target.value })} maxLength={60} placeholder="Sales helper" autoComplete="off" />
      </div>
      <fieldset className="chat-setup-field">
        <legend>Icon</legend>
        <div className="chat-setup-icons">
          {[null, ...CHAT_ICON_IDS].map((icon) => {
            const { label, Icon } = icon ? CHAT_ICONS[icon] : { label: "No icon", Icon: Ban }
            return (
              <label key={label} className="chat-setup-icon" title={label}>
                <input type="radio" name={`${id}-icon`} aria-label={label} checked={value.icon === icon} onChange={() => set({ icon })} />
                <Icon aria-hidden strokeWidth={1.8} />
              </label>
            )
          })}
        </div>
      </fieldset>
      <div className="chat-setup-field">
        <label htmlFor={`${id}-focus`}>Starts from</label>
        <select id={`${id}-focus`} value={focusValue(value.focus, options)} onChange={(e) => set({ focus: focusFrom(e.target.value) })} className="h-9 w-full min-w-0 rounded-md border px-3 text-sm">
          <option value="">Anything in the company</option>
          {options.departments.length > 0 ? (
            <optgroup label="Departments">
              {options.departments.map((d) => (
                <option key={d.id} value={`department:${d.id}`}>
                  {d.name}
                </option>
              ))}
            </optgroup>
          ) : null}
          {options.skills.length > 0 ? (
            <optgroup label="Skills">
              {options.skills.map((s) => (
                <option key={s.id} value={`skill:${s.id}`}>
                  {s.name}
                </option>
              ))}
            </optgroup>
          ) : null}
        </select>
      </div>
      <div className="chat-setup-field">
        <label htmlFor={`${id}-instruction`}>Always do this</label>
        <Textarea id={`${id}-instruction`} value={value.instruction} onChange={(e) => set({ instruction: e.target.value })} maxLength={INSTRUCTION_MAX} rows={2} placeholder="Answer in two lines, and end with the next step." />
      </div>
    </fieldset>
  )
}

type Saved = { chatId: string; message: string }
type SetupProps = { companyId: string; /** "new": a chat with no messages yet, saved under `newChatId()`. */ chatId: string; newChatId?: () => string; onSaved: (saved: Saved) => void }

export function ChatSetupDialog({ open, onOpenChange, opener, ...form }: SetupProps & { open: boolean; onOpenChange: (open: boolean) => void; /** Gets keyboard focus back: Radix only does that for its own trigger. */ opener: RefObject<HTMLElement | null> }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className="max-w-lg"
        onCloseAutoFocus={(event) => {
          event.preventDefault()
          opener.current?.focus()
        }}
      >
        {/* Mounted only while open, so it always reads what is saved now. */}
        <SetupForm {...form} onClose={() => onOpenChange(false)} />
      </DialogContent>
    </Dialog>
  )
}

function SetupForm({ companyId, chatId, newChatId, onSaved, onClose }: SetupProps & { onClose: () => void }) {
  const [value, setValue] = useState<ChatSetupInput | null>(null)
  const [options, setOptions] = useState<Options>({ departments: [], skills: [] })
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let live = true
    void getChatSetup(companyId, chatId)
      .catch(() => ({ ok: false as const, message: FAILED }))
      .then((res) => {
        if (!live) return
        if (!res.ok) return setError(res.message)
        setOptions({ departments: res.departments, skills: res.skills })
        setValue(res.setup)
      })
    return () => {
      live = false
    }
  }, [companyId, chatId])

  async function save() {
    if (!value) return
    setPending(true)
    setError(null)
    const create = chatId === "new"
    const id = create ? (newChatId?.() ?? crypto.randomUUID()) : chatId
    // A focus that no longer exists reads as "Anything" above, so that is what is saved.
    const res = await saveChatSetup(companyId, id, { ...value, focus: focusFrom(focusValue(value.focus, options)) }, create).catch(() => ({ ok: false as const, message: FAILED }))
    setPending(false)
    if (!res.ok) return setError(res.message)
    onClose()
    onSaved(res)
  }

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault()
        // React bubbles a portalled form's submit to the page behind it.
        event.stopPropagation()
        void save()
      }}
      className="flex min-h-0 flex-col gap-4"
    >
      <DialogHeader>
        <DialogTitle className="px-8 sm:pl-0">Set up this chat</DialogTitle>
        <DialogDescription>It starts from what you choose here, and shares one company memory with your other chats. Pick its AI at the top of the chat.</DialogDescription>
      </DialogHeader>
      <div className="min-h-0 overflow-y-auto">
        {value ? <ChatSetupFields value={value} options={options} disabled={pending} onChange={setValue} /> : error ? null : <p className="text-sm text-muted-foreground">Loading…</p>}
      </div>
      {error ? (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      ) : null}
      <DialogFooter className="pb-0.5">
        <Button type="button" variant="outline" onClick={onClose} disabled={pending}>
          Cancel
        </Button>
        <Button type="submit" disabled={pending || !value}>
          {pending ? "Saving…" : "Save"}
        </Button>
      </DialogFooter>
    </form>
  )
}

/** A new chat now has an address of its own: go there, with what was typed. A full load, as Clear does, so the sidebar's list is rebuilt too. */
export function afterSetup(companyId: string, chatId: string, savedId: string, refresh: () => void): void {
  if (chatId !== "new") return refresh()
  try {
    const typed = localStorage.getItem(draftKey({ companyId, chatId: "new" }))
    if (typed) {
      localStorage.setItem(draftKey({ companyId, chatId: savedId }), typed)
      localStorage.removeItem(draftKey({ companyId, chatId: "new" }))
    }
  } catch {
    // Storage can be off; the new chat just starts empty.
  }
  window.location.replace(`/c/${encodeURIComponent(companyId)}/chat/${savedId}`)
}

/** The header's way in, beside the AI picker. */
export function ChatSetupButton({ companyId, chatId }: { companyId: string; chatId: string }) {
  const [open, setOpen] = useState(false)
  const opener = useRef<HTMLButtonElement>(null)
  const menu = useContext(AiMenuContext)
  const router = useRouter()
  return (
    <>
      <Tip text="Set up this chat: its name, icon, focus and standing instruction" side="bottom">
        <button ref={opener} type="button" className="chat-menu-trigger" aria-label="Set up this chat" onClick={() => setOpen(true)}>
          <SlidersHorizontal aria-hidden />
        </button>
      </Tip>
      <ChatSetupDialog companyId={companyId} chatId={chatId} newChatId={menu?.newChatId} open={open} onOpenChange={setOpen} opener={opener} onSaved={(saved) => afterSetup(companyId, chatId, saved.chatId, () => router.refresh())} />
    </>
  )
}
