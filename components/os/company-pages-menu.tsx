"use client"

import Link from "next/link"
import { DropdownMenu } from "radix-ui"
import { companyPageLinks } from "@/lib/os/nav"

/**
 * The company's own pages (What Alacrán knows, Records, Company profile, and
 * Skills in advanced mode) as menu items. The same list sits in the company
 * switcher and in the chat's name menu, so each page is two clicks from the
 * chat at every width.
 */
export function CompanyPagesMenu({ companyId, advanced }: { companyId: string; advanced: boolean }) {
  return (
    <>
      {companyPageLinks(companyId, advanced).map((link) => (
        <DropdownMenu.Item key={link.href} asChild className="glass-menu-item">
          <Link href={link.href} prefetch={false}>
            {link.label}
          </Link>
        </DropdownMenu.Item>
      ))}
    </>
  )
}
