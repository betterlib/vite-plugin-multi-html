import path from "node:path";
import { defineConfig } from "vitest/config";

/** Lets the configs shown in the README import the package by its name. */
const packageSources = {
  "vite-plugin-multi-html/compat": path.resolve("src/compat.ts"),
  "vite-plugin-multi-html": path.resolve("src/index.ts"),
};

export default defineConfig({
  test: {
    projects: [
      {
        test: { name: "unit", include: ["src/**/*.test.ts"] },
      },
      {
        resolve: { alias: packageSources },
        test: {
          name: "vite-latest",
          include: ["test/**/*.test.ts"],
          testTimeout: 15_000,
        },
      },
      {
        resolve: { alias: { ...packageSources, vite: "vite-lowest" } },
        test: {
          name: "vite-lowest",
          include: ["test/**/*.test.ts"],
          testTimeout: 15_000,
        },
      },
    ],
  },
});
