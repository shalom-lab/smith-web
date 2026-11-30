import { copyFile } from "node:fs/promises"
import { resolve } from "node:path"
import react from "@vitejs/plugin-react"
import { defineConfig } from "vite"

export default defineConfig({
  base: "/smith-web/",
  plugins: [
    react(),
    {
      name: "pages-fallback",
      apply: "build",
      async writeBundle(output) {
        const dir = output.dir ?? "dist"
        await copyFile(resolve(dir, "index.html"), resolve(dir, "404.html"))
      },
    },
  ],
})
