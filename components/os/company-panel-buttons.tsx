"use client"

import Link from "next/link"
import { usePathname, useSearchParams } from "next/navigation"
import { BookOpen, FolderTree } from "lucide-react"
import { AdvancedOnly } from "@/components/advanced-only"
import { Tip } from "@/components/os/tip"
import { openPanel, showsPanels, type CompanyPanel } from "@/lib/os/company-panel"

/** Files and Skills, at the right of the toolbar: the same two buttons for one chat and for several side by side. */
export function CompanyPanelButtons() {
  const pathname = usePathname() || "/"
  const open = openPanel(useSearchParams())
  if (!showsPanels(pathname)) return null
  const button = (panel: CompanyPanel, label: string, tip: string, Icon: typeof BookOpen) => (
    <Tip text={open === panel ? `Close ${label.toLowerCase()}` : tip} side="bottom">
      <Link href={open === panel ? pathname : `${pathname}?${panel}=1`} scroll={false} aria-label={label} aria-current={open === panel ? "true" : undefined}>
        <Icon aria-hidden /> <span>{label}</span>
      </Link>
    </Tip>
  )
  return (
    <nav className="app-toolbar-company" aria-label="This company">
      {/* Advanced only (a new surface starts hidden in the simple mode). */}
      <AdvancedOnly>{button("files", "Files", "The company's files. Click one to open and edit it, or @ to mention it", FolderTree)}</AdvancedOnly>
      {button("skills", "Skills", "What your assistant knows how to do. Type / in the message box to use one", BookOpen)}
    </nav>
  )
}
