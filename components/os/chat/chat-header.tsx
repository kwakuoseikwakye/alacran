"use client"

import type { ReactNode } from "react"
import { ChevronDown } from "lucide-react"
import { DropdownMenu } from "radix-ui"
import { CompanyPagesMenu } from "@/components/os/company-pages-menu"
import { useAdvancedMode } from "@/components/advanced-only"
import type { ChatIconId } from "@/lib/chat/profile"
import { ChatIcon } from "./chat-icon"
import { CHAT_MENU_SLOT } from "./chat-controls"

/**
 * The chat's only header: the chat's own name and icon once it has them, else the assistant's name, which opens a menu of the
 * company's pages (so Records and Skills are two clicks from the
 * chat at every width), and a right-hand slot for the AI chip and the chat's
 * ⋯ menu.
 */
export function ChatHeader({ name, icon, companyId, children }: { name: string; icon?: ChatIconId; companyId: string; children?: ReactNode }) {
  const advanced = useAdvancedMode()
  return (
    <header className="home-chat-top">
      <h1>
        <DropdownMenu.Root>
          <DropdownMenu.Trigger asChild>
            <button type="button" className="home-chat-name">
              {icon ? <ChatIcon id={icon} /> : null}
              {/* The page's main landmark is named by this span alone: the name, not ", company pages". */}
              <span id="home-title">{name}</span>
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
      <div className="ai-chip">
        {children}
        {/* The open chat draws its ⋯ menu here (ChatControls, through InTopBar). */}
        <span id={CHAT_MENU_SLOT} className="chat-menu-slot" />
      </div>
    </header>
  )
}
