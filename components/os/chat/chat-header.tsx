"use client"

import type { ReactNode } from "react"
import { ChevronDown } from "lucide-react"
import { DropdownMenu } from "radix-ui"
import { CompanyPagesMenu } from "@/components/os/company-pages-menu"
import { useAdvancedMode } from "@/components/advanced-only"

/**
 * The chat's only header: the assistant's name, which opens a menu of the
 * company's pages (so What Alacrán knows and Records are two clicks from the
 * chat at every width), and a right-hand slot for the AI chip.
 */
export function ChatHeader({ name, companyId, children }: { name: string; companyId: string; children?: ReactNode }) {
  const advanced = useAdvancedMode()
  return (
    <header className="home-chat-top">
      <h1 id="home-title">
        <DropdownMenu.Root>
          <DropdownMenu.Trigger asChild>
            <button type="button" className="home-chat-name">
              {name}
              <ChevronDown aria-hidden />
              <span className="sr-only">, company pages</span>
            </button>
          </DropdownMenu.Trigger>
          <DropdownMenu.Portal>
            <DropdownMenu.Content align="start" sideOffset={6} className="glass-menu">
              <CompanyPagesMenu companyId={companyId} advanced={advanced} />
            </DropdownMenu.Content>
          </DropdownMenu.Portal>
        </DropdownMenu.Root>
      </h1>
      <div className="ai-chip">{children}</div>
    </header>
  )
}
