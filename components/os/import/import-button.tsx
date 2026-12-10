"use client"

import React, { useState } from "react"
import { useRouter } from "next/navigation"
import { Button } from "@/components/ui/button"
import { ImportDialog } from "./import-dialog"

export function ImportButton(): React.ReactElement {
  const [open, setOpen] = useState(false)
  const router = useRouter()
  return (
    <>
      <Button variant="outline" onClick={() => setOpen(true)}>Bring in skills from this computer</Button>
      {/* Remount per open so each opening scans fresh. */}
      {open && <ImportDialog open onOpenChange={setOpen} onImported={() => router.refresh()} />}
    </>
  )
}
