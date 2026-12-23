"use client"

import { useState } from "react"
import { usePathname, useRouter } from "next/navigation"
import { Check, ChevronsUpDown, LayoutGrid } from "lucide-react"
import { DropdownMenu } from "radix-ui"
import { AlacranMark } from "@/components/alacran-mark"
import { resolveTopbarBreadcrumbs } from "@/components/os/topbar"
import { CompanyPagesMenu } from "@/components/os/company-pages-menu"
import { useAdvancedMode } from "@/components/advanced-only"

/** The cookie lib/os/active-company.ts reads (ACTIVE_COMPANY_COOKIE; that module is server-only). */
export function rememberCompany(id: string, doc: { cookie: string } = document) {
  doc.cookie = `alacran-active-company=${encodeURIComponent(id)}; path=/; max-age=31536000; SameSite=Lax`
}

/** The remembered company, if it is still one of `known` (the cookie is a hint, never a promise). */
export function rememberedCompany(known: string[], doc: { cookie: string } = document): string | null {
  const raw = doc.cookie.split("; ").find((c) => c.startsWith("alacran-active-company="))?.slice("alacran-active-company=".length)
  let id: string | null = null
  try {
    id = raw ? decodeURIComponent(raw) : null
  } catch {
    // A malformed cookie (half an escape) is no company, never a crashed shell.
    return null
  }
  return id && known.includes(id) ? id : null
}

/**
 * The company the shell speaks for. The root fallback starts from the id the server read off the cookie at
 * load (so the first render matches the server's), then prefers the cookie as re-read on each page, since a
 * company opened by a link since then has changed it. A company-scoped shell always uses its own id.
 * `cookie` is undefined until it has been read.
 */
export function activeCompanyId(rootFallback: boolean, companyId: string | null, cookie: string | null | undefined): string | null {
  return rootFallback && cookie !== undefined ? cookie : companyId
}

function CompanyLogo({ src }: { src: string }) {
  // eslint-disable-next-line @next/next/no-img-element -- a small picture saved in the app, not a file next/image can optimise
  return <img src={src} alt="" className="company-switcher-logo" />
}

/**
 * The company you are in, and the way to another one — the top of the
 * sidebar. Switching keeps you on the same page of the next company, and the
 * choice is remembered in the cookie the root layout reads for pages that are
 * not company-scoped (the picker, Preferences, Connected tools). The active
 * company's own pages (Company profile among them) open from here too.
 */
export function CompanySwitcher({
  companies,
  activeCompanyId,
  collapsed = false,
}: {
  companies: Array<{ id: string; name: string; logo?: string }>
  activeCompanyId: string | null
  collapsed?: boolean
}) {
  const pathname = usePathname() || "/"
  const router = useRouter()
  const advanced = useAdvancedMode()
  const [filter, setFilter] = useState("")
  const { companyLabel, targetPathForCompany } = resolveTopbarBreadcrumbs(pathname, activeCompanyId, companies)
  const shown = companies.filter((company) => company.name.toLowerCase().includes(filter.toLowerCase()))

  const logo = companies.find((company) => company.id === activeCompanyId)?.logo

  function choose(id: string) {
    rememberCompany(id)
    router.push(targetPathForCompany(id))
  }

  function chooseAll() {
    document.cookie = "alacran-active-company=; path=/; max-age=0; SameSite=Lax"
    router.push("/")
  }

  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger asChild>
        <button type="button" className="company-switcher" aria-label={`${companyLabel} — switch company`}>
          {logo ? <CompanyLogo src={logo} /> : <AlacranMark className="w-[18px]" priority />}
          {collapsed ? null : (
            <>
              <span className="company-switcher-name">{companyLabel}</span>
              <ChevronsUpDown aria-hidden />
            </>
          )}
        </button>
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content align="start" sideOffset={6} className="glass-menu">
          {companies.length > 5 ? (
            <input
              type="text"
              className="glass-menu-search"
              placeholder="Find a company"
              aria-label="Find a company"
              value={filter}
              onChange={(event) => setFilter(event.target.value)}
              onKeyDown={(event) => event.stopPropagation()}
            />
          ) : null}
          {shown.map((company) => (
            <DropdownMenu.Item key={company.id} onSelect={() => choose(company.id)} className="glass-menu-item">
              {company.logo ? <CompanyLogo src={company.logo} /> : null}
              <span>{company.name}</span>
              {company.id === activeCompanyId ? <Check aria-hidden className="glass-menu-check" /> : null}
            </DropdownMenu.Item>
          ))}
          {shown.length === 0 ? <p className="glass-menu-empty">No company by that name</p> : null}
          <DropdownMenu.Separator className="glass-menu-separator" />
          {activeCompanyId ? (
            <>
              <CompanyPagesMenu companyId={activeCompanyId} advanced={advanced} />
              <DropdownMenu.Separator className="glass-menu-separator" />
            </>
          ) : null}
          <DropdownMenu.Item onSelect={chooseAll} className="glass-menu-item">
            <LayoutGrid aria-hidden />
            <span>All companies</span>
          </DropdownMenu.Item>
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  )
}
