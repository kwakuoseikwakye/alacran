"use server"

import { revalidatePath } from "next/cache"
import {
  chooseComposioAccountImpl,
  labelComposioAccountImpl,
  removeComposioKeyImpl,
  saveComposioKeyImpl,
  setComposioEnabledImpl,
} from "./settings-impl"
import {
  clearComposioCache,
  connectComposioToolkitImpl,
  disconnectComposioAccountImpl,
  refreshComposioAccountsImpl,
  searchComposioCatalogImpl,
} from "./catalog"
import type { Toolkit } from "./client"
import type { ComposioAccount } from "./settings-impl"

type Fail = { ok: false; message: string }
type Saved = { ok: true } | Fail

/** Never a bare `return impl(...)`: a throw would reach the person as Next's redacted production error. */
async function answer<T extends { ok: boolean }>(run: () => Promise<T | Fail>, revalidate = false): Promise<T | Fail> {
  try {
    const result = await run()
    if (result.ok && revalidate) {
      try {
        revalidatePath("/", "layout")
      } catch {
        // Saved; a stale page is not an error.
      }
    }
    return result
  } catch {
    return { ok: false, message: "Couldn't do that. Try again." }
  }
}

export async function saveComposioKey(key: string): Promise<Saved> {
  return answer(async () => {
    const r = await saveComposioKeyImpl(key)
    if (r.ok) clearComposioCache()
    return r
  }, true)
}

export async function removeComposioKey(): Promise<Saved> {
  return answer(async () => {
    clearComposioCache()
    return removeComposioKeyImpl()
  }, true)
}

export async function setComposioEnabled(on: boolean): Promise<Saved> {
  return answer(() => setComposioEnabledImpl(on === true), true)
}

export async function searchComposioApps(search: string): Promise<{ ok: true; toolkits: Toolkit[] } | Fail> {
  return answer(() => searchComposioCatalogImpl(search))
}

export async function connectComposioApp(toolkit: string): Promise<{ ok: true; url: string } | Fail> {
  return answer(() => connectComposioToolkitImpl(toolkit))
}

export async function refreshComposioAccounts(): Promise<{ ok: true; accounts: Record<string, ComposioAccount[]> } | Fail> {
  return answer(() => refreshComposioAccountsImpl(), true)
}

export async function disconnectComposioAccount(toolkit: string, id: string): Promise<Saved> {
  return answer(() => disconnectComposioAccountImpl(toolkit, id), true)
}

export async function labelComposioAccount(toolkit: string, id: string, label: string): Promise<Saved> {
  return answer(() => labelComposioAccountImpl(toolkit, id, label))
}

export async function chooseComposioAccount(toolkit: string, id: string): Promise<Saved> {
  return answer(() => chooseComposioAccountImpl(toolkit, id), true)
}
