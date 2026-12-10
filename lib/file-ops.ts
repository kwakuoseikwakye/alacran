"use server"

import {
  createEntryImpl,
  deleteEntryImpl,
  listFolderImpl,
  moveEntryImpl,
  type FileOpResult,
  type FolderEntry,
} from "./file-ops-impl"

// Never a bare `return impl(...)`: a throw would reach the person as Next's redacted digest, so a
// surprise comes back as a sentence instead.
const sentence = (err: unknown) => (err instanceof Error ? err.message : String(err))

export async function createEntry(
  parentPath: string,
  name: string,
  kind: "file" | "folder"
): Promise<FileOpResult> {
  try {
    return await createEntryImpl(parentPath, name, kind)
  } catch (err) {
    return { ok: false, message: sentence(err) }
  }
}

export async function moveEntry(fromPath: string, toRelativePath: string): Promise<FileOpResult> {
  try {
    return await moveEntryImpl(fromPath, toRelativePath)
  } catch (err) {
    return { ok: false, message: sentence(err) }
  }
}

export async function deleteEntry(targetPath: string): Promise<FileOpResult> {
  try {
    return await deleteEntryImpl(targetPath)
  } catch (err) {
    return { ok: false, message: sentence(err) }
  }
}

export async function listFolder(dirPath: string): Promise<{ entries: FolderEntry[] } | { error: string }> {
  try {
    return await listFolderImpl(dirPath)
  } catch (err) {
    return { error: sentence(err) }
  }
}
