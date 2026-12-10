"use client"

import React from "react"
import { BrandLogo } from "@/lib/os/connectors/brand-logos"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog"
import type { CatalogEntry } from "@/lib/os/connectors/integrations-catalog"

/**
 * Read-only detail for one MCP server. This page is nav-labelled
 * `scope: "system"` — it owns the machine's POOL of known servers, not any
 * one company's `.mcp.json`. `entry.connected` already means "in the pool"
 * (lib/os/connectors/integrations-catalog.ts), so there is nothing left to
 * toggle here.
 *
 * This modal used to write straight to one company's `.mcp.json`, scoped by
 * an `activeCompanyId` read off a cookie — on a page that claims to be
 * machine-wide. That mismatch is the bug the per-company-connections feature
 * exists to fix: picking a tool for a specific company now happens in that
 * company's own Company Info & Settings ("What this company uses"), where
 * the company is explicit rather than whatever the topbar happened to have
 * selected.
 */
export function McpSetupModal({
  open,
  onClose,
  entry,
}: {
  open: boolean
  onClose: () => void
  entry: CatalogEntry
}) {
  if (!open) return null

  return (
    // The app's shared dialog (Escape, a click outside and the X close it), in plain words: what it is, whether it is
    // on this computer, and the two steps that put it to work for a company.
    <Dialog open onOpenChange={(next) => !next && onClose()}>
      <DialogContent className="gap-5 sm:max-w-lg">
        <div className="flex shrink-0 items-center gap-3 pr-8">
          <BrandLogo slug={entry.slug} name={entry.name} size={36} />
          <div className="min-w-0">
            <DialogTitle className="text-base">{entry.name}</DialogTitle>
            <DialogDescription className="text-xs">{entry.tagline}</DialogDescription>
          </div>
        </div>

        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto text-sm">
          <p>
            {entry.connected
              ? `${entry.name} is ready on this computer. Each company chooses whether its assistant may use it.`
              : `${entry.name} isn't set up on this computer yet.`}
          </p>
          <ol className="list-decimal space-y-2 pl-5 text-muted-foreground">
            <li>
              Open the company&apos;s <strong className="text-foreground">Company profile</strong> and switch {entry.name} on under{" "}
              &ldquo;What your assistant may use&rdquo;.
            </li>
            <li>
              The first time, sign in once: in that company&apos;s Terminal, run <code>claude</code> and type <code>/mcp</code>. Your browser
              opens to {entry.name}&apos;s own sign-in.
            </li>
          </ol>
          {entry.mcpUrl && (
            <p className="text-xs text-muted-foreground">
              Address: <code className="break-all">{entry.mcpUrl}</code>
            </p>
          )}
        </div>

        <div className="flex shrink-0 justify-end border-t border-os-border pt-4">
          <Button type="button" size="sm" onClick={onClose}>
            Done
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}
