"use client"

import { useState } from "react"
import { Button } from "@/components/ui/button"
import { Textarea } from "@/components/ui/textarea"
import { Input } from "@/components/ui/input"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import { DiffView } from "@/components/diff-view"
import { saveSkillContent } from "@/lib/save-skill-content"
import { ROOM_FOR_BUTTON } from "@/components/file-actions"

export function SkillEditor({
  path,
  initialContent,
  editing,
  onEditingChange,
  onSaved,
}: {
  path: string
  initialContent: string
  /** Controlled: the "Edit" tab lives in the parent's own tab row now, not
   *  here, so entering/leaving edit mode is driven from outside. */
  editing: boolean
  onEditingChange: (editing: boolean) => void
  onSaved?: (newContent: string) => void
}) {
  const [draft, setDraft] = useState(initialContent)
  const [savedContent, setSavedContent] = useState(initialContent)
  const [confirmOpen, setConfirmOpen] = useState(false)
  const [pending, setPending] = useState(false)
  const [message, setMessage] = useState<string | null>(null)
  const [commitMessage, setCommitMessage] = useState("")

  function cancelEditing() {
    setDraft(savedContent)
    setCommitMessage("")
    onEditingChange(false)
    setMessage(null)
  }

  async function handleConfirmSave() {
    setPending(true)
    const result = await saveSkillContent(path, draft, commitMessage.trim() || undefined)
    setPending(false)
    setConfirmOpen(false)
    setMessage(result.message)
    if (result.saved) {
      setSavedContent(draft)
      onEditingChange(false)
      onSaved?.(draft)
    }
  }

  if (!editing) {
    return (
      <div className="space-y-2">
        <pre className="whitespace-pre-wrap text-sm">{savedContent}</pre>
        {message && <p className="text-xs text-muted-foreground">{message}</p>}
      </div>
    )
  }

  return (
    <div className="space-y-2">
      <Textarea
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        className="min-h-[50vh] font-mono text-sm"
      />
      <div className="flex gap-2">
        <Button size="sm" onClick={() => setConfirmOpen(true)} disabled={draft === savedContent || pending}>
          Save
        </Button>
        <Button size="sm" variant="outline" onClick={cancelEditing}>
          Cancel
        </Button>
      </div>
      {message && <p className="text-xs text-muted-foreground">{message}</p>}

      <AlertDialog open={confirmOpen} onOpenChange={setConfirmOpen}>
        <AlertDialogContent className={`max-w-2xl ${ROOM_FOR_BUTTON}`}>
          <AlertDialogHeader>
            <AlertDialogTitle>Save changes?</AlertDialogTitle>
            <AlertDialogDescription asChild>
              <div className="max-h-[60vh] overflow-y-auto">
                <DiffView oldText={savedContent} newText={draft} />
              </div>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <div className="space-y-1">
            <label className="text-sm font-medium">Commit message (optional)</label>
            <Input
              value={commitMessage}
              onChange={(e) => setCommitMessage(e.target.value)}
              placeholder={`Edit ${path.split("/").pop() ?? path} via AI-Native control panel`}
            />
          </div>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={handleConfirmSave}>Confirm &amp; commit</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}
