"use server"

import {
  createEntryImpl,
  deleteEntryImpl,
  listFolderImpl,
  moveEntryImpl,
  readTextFileImpl,
  saveTextFileImpl,
  type FileOpResult,
  type FolderEntry,
  type OpenedFile,
  type SavedFile,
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

/** A file's text for the editor above the chat. */
export async function readTextFile(filePath: string): Promise<OpenedFile> {
  try {
    return await readTextFileImpl(filePath)
  } catch (err) {
    return { ok: false, message: sentence(err) }
  }
}

/** Save the editor's text over the file it opened; refused when the file changed meanwhile. */
export async function saveTextFile(filePath: string, content: string, base: string): Promise<SavedFile> {
  try {
    return await saveTextFileImpl(filePath, content, base)
  } catch (err) {
    return { ok: false, message: sentence(err) }
  }
}
