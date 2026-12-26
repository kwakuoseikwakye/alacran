// Types for chat-cli.mjs, which is plain JavaScript so it runs with nothing but `node`.
export const HELP: string
export function run(
  argv: string[],
  over?: Partial<{
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    fetch: (url: any, init: any) => Promise<Response>
    readKeyFile: () => Promise<string>
    readStdin: () => Promise<string>
    sleep: (ms: number) => Promise<void>
    say: (line: string) => void
    now: () => number
  }>
): Promise<{ out?: string; err?: string; code: number }>
