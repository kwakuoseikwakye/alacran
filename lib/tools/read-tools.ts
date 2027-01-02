/**
 * The tools the assistant may call without the app being asked (fail closed: anything not listed here is a write. In a
 * chat it goes through `decide()`: a yes at Full access, a card at Ask. With nobody there it can only be drafted). Bare tool names as the server reports them. An entry needs the vendor's own
 * published tool list and only get/list/search/read tools; a preset with no verified list stays [].
 */
export const READ_TOOLS: Record<string, string[]> = {
  // https://developers.figma.com/docs/figma-mcp-server/tools-and-prompts/ (read-looking get_/search tools only;
  // download_assets and the weave_* family are left out on purpose)
  figma: ["get_design_context", "get_metadata", "get_screenshot", "get_variable_defs", "get_figjam", "get_libraries", "get_code_connect_map", "search_design_system", "whoami"],
  // Vercel's page links a tools catalogue (/docs/agent-resources/vercel-mcp/tools) that was not fetched: unverified.
  vercel: [],
  canva: [],
  lovable: [],
  docusign: [],
  freee: [],
}

/** `toolId` is `mcp:<preset>`. Composio tools are decided by their own metadata (H5), never by this list. */
export function isReadTool(toolId: string, toolName: string): boolean {
  if (!toolId.startsWith("mcp:")) return false
  const names = Object.hasOwn(READ_TOOLS, toolId.slice(4)) ? READ_TOOLS[toolId.slice(4)] : []
  return names.includes(toolName)
}
