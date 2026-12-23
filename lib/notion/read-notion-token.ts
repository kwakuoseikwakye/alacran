import { resolveCredential } from "../credentials/resolve"
import type { ReadFileFn } from "../company-env"

export type { ReadFileFn } from "../company-env"
export { extractEnvVar } from "../company-env"

/** The Notion key this company uses: its own `.env` first, then the one saved on this computer. */
export async function readNotionToken(agentRootPath: string, readFileFn?: ReadFileFn, envLocalPath?: string): Promise<string | null> {
  return (await resolveCredential(agentRootPath, "NOTION_API_KEY", { readFileFn, envLocalPath })).value
}
