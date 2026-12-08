import react from "@vitejs/plugin-react-oxc";
import autoprefixer from "autoprefixer";
import tailwindcss from "tailwindcss";
import { defineConfig } from "vite";
import tsconfigPaths from "vite-tsconfig-paths";

import { getLastCommit } from "./commit-info";
import {
  aliasTsconfig,
  helloTerrainAliases,
  helloTerrainDedupe,
  helloTerrainPackages,
  workspacePackages,
} from "./vite.hello-terrain.mts";

const commitInfo = getLastCommit({});

// https://vitejs.dev/config
export default defineConfig({
  resolve: {
    alias: helloTerrainAliases,
    dedupe: helloTerrainDedupe,
    preserveSymlinks: true,
  },
  optimizeDeps: {
    esbuildOptions: { target: "esnext" },
    exclude: [...helloTerrainPackages, ...workspacePackages],
    include: ["three/webgpu", "three/tsl"],
  },
  build: { target: "esnext", outDir: "../_dist" },
  plugins: [react(), tsconfigPaths({ projects: [aliasTsconfig] })],
  css: {
    postcss: {
      plugins: [tailwindcss(), autoprefixer()],
    },
  },
  server: {
    headers: {
      "Cross-Origin-Opener-Policy": "same-origin",
      "Cross-Origin-Embedder-Policy": "require-corp",
    },
  },
  define: {
    __COMMIT_INFO__: JSON.stringify(commitInfo),
    __BUILD_INFO__: JSON.stringify({
      buildTime: Date.now(),
    }),
  },
});
