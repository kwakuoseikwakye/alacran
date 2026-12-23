import { defineConfig } from "vitest/config"
import path from "node:path"

export default defineConfig({
  resolve: {
    alias: {
      "@": path.resolve(__dirname),
    },
  },
  test: {
    environment: "node",
    // No test reads the keys saved on the computer it runs on.
    env: { ALACRAN_ENV_LOCAL: "/nonexistent/alacran-tests.env", FOUNDER_OS_ENV_LOCAL: "", NOTION_API_KEY: "", NOTION_TOKEN: "" },
    include: ["instrumentation.test.ts", "lib/**/*.test.ts", "components/**/*.test.ts", "app/**/*.test.ts", "app/**/*.test.tsx", "components/**/*.test.tsx"],
  },
})
