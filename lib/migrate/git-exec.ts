import { spawn } from "node:child_process"
import type { ExecFileFn } from "../terminal-launch-command"

/**
 * The 1.0 migration runs git in users' own repositories on the first launch of
 * the update, where a hang is the one thing a user can't diagnose: a commit
 * hook that reads stdin, a pinentry for `commit.gpgsign`, husky running tests.
 */
export const GIT_CALL_TIMEOUT_MS = 15_000
/** The whole folder-move step, which is awaited before the server serves. */
export const MOVE_STEP_CAP_MS = 60_000

export class GitTimeoutError extends Error {}

/**
 * Non-interactive git: stdin is closed (a hook reading it gets EOF, not a
 * wait), no credential prompt, and the process is sent SIGTERM at `timeoutMs`
 * — not SIGKILL, so git removes its own `index.lock` on the way out.
 * `execFile` can't do this: it ignores `stdio` and leaves stdin an open pipe.
 */
export function nonInteractiveExec(timeoutMs = GIT_CALL_TIMEOUT_MS): ExecFileFn {
  return (command, args) =>
    new Promise((resolve, reject) => {
      const child = spawn(command, args, {
        stdio: ["ignore", "pipe", "pipe"],
        env: { ...process.env, GIT_TERMINAL_PROMPT: "0" },
        timeout: timeoutMs,
      })
      let stdout = ""
      let stderr = ""
      child.stdout.setEncoding("utf-8").on("data", (d: string) => (stdout += d))
      child.stderr.setEncoding("utf-8").on("data", (d: string) => (stderr += d))
      child.on("error", reject)
      child.on("close", (code, signal) => {
        if (code === 0) resolve({ stdout, stderr })
        else reject(Object.assign(new Error(stderr.trim() || `${command} exited ${code ?? signal}`), { code, stdout, stderr }))
      })
    })
}

/**
 * Settle every call within `ms()` even if the process never does — a hook's
 * grandchild holding the pipes open keeps `close` from ever firing. A timeout
 * rejects with GitTimeoutError, which callers treat as "skip, try next launch".
 */
export function withTimeout(exec: ExecFileFn, ms: () => number): ExecFileFn {
  return (command, args) =>
    new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new GitTimeoutError(`${command} ${args.join(" ")} timed out`)), Math.max(0, ms()))
      exec(command, args).then(
        (r) => (clearTimeout(timer), resolve(r)),
        (e) => (clearTimeout(timer), reject(e))
      )
    })
}
