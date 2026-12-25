"use server"

import { discardOwnCopyImpl, keepOwnCopyImpl, ownCopyDiffImpl, ownCopyViewImpl, startOwnCopyImpl, type OwnCopyDiff, type OwnCopyView } from "./own-copy-impl"

const FAILED = "That didn't go through. Try again in a moment."

// Thin boundaries, domain parameters only. The Impls shape-check every argument and never throw; the try/catch is here
// anyway so a surprise reaches the page as a sentence, never a redacted digest (v91).

/** Gives a chat its own copy of the company's files; a chat with no messages yet is made under this id. */
export async function startOwnCopy(companyId: string, chatId: string): Promise<{ ok: true; chatId: string; note?: string } | { ok: false; message: string }> {
  try {
    return await startOwnCopyImpl(companyId, chatId)
  } catch {
    return { ok: false, message: FAILED }
  }
}

/** What the copy changes, file by file. */
export async function ownCopyView(companyId: string, chatId: string): Promise<OwnCopyView> {
  try {
    return await ownCopyViewImpl(companyId, chatId)
  } catch {
    return { ok: false, message: FAILED }
  }
}

/** One changed file, in the company and in the copy. */
export async function ownCopyDiff(companyId: string, chatId: string, file: string): Promise<OwnCopyDiff | null> {
  try {
    return await ownCopyDiffImpl(companyId, chatId, file)
  } catch {
    return null
  }
}

/** Puts the copy's changes in the company. `seen`: the files the person was shown. */
export async function keepOwnCopy(companyId: string, chatId: string, seen: string[]): Promise<{ ok: boolean; message: string }> {
  try {
    return await keepOwnCopyImpl(companyId, chatId, seen)
  } catch {
    return { ok: false, message: FAILED }
  }
}

/** Throws the copy away; the company stays as it is. */
export async function discardOwnCopy(companyId: string, chatId: string, seen: string[]): Promise<{ ok: boolean; message: string }> {
  try {
    return await discardOwnCopyImpl(companyId, chatId, seen)
  } catch {
    return { ok: false, message: FAILED }
  }
}
