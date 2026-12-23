"use client"

import { useState } from "react"
import { useRouter } from "next/navigation"
import { Button } from "@/components/ui/button"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog"
import { removeCompany } from "@/lib/remove-company"

export const REMOVE_BLURB = "Removes this company from the dashboard. Your files stay right where they are."

export function RemoveCompanyButton({ id, name, label = "Remove" }: { id: string; name: string; label?: string }) {
  const router = useRouter()
  const [pending, setPending] = useState(false)
  const [message, setMessage] = useState<string | null>(null)

  async function handleConfirm() {
    setPending(true)
    const result = await removeCompany(id)
    setPending(false)
    if (result.ok) {
      // Its own pages are gone now, so refreshing one would show "not found".
      if (`${window.location.pathname}/`.startsWith(`/c/${id}/`)) router.push("/")
      else router.refresh()
    } else {
      setMessage(result.message)
    }
  }

  return (
    <div className="space-y-1">
      <AlertDialog>
        <AlertDialogTrigger asChild>
          <Button size="sm" variant="outline" disabled={pending}>
            {label}
          </Button>
        </AlertDialogTrigger>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Remove &quot;{name}&quot;?</AlertDialogTitle>
            <AlertDialogDescription>
              Alacrán stops showing this company. Its folder and everything in it stay on your computer.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={handleConfirm}>Remove</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      {message && <p className="text-xs text-destructive">{message}</p>}
    </div>
  )
}
