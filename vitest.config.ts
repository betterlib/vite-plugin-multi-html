import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    projects: [
      {
        test: { name: "unit", include: ["src/**/*.test.ts"] },
      },
      {
        test: {
          name: "vite-latest",
          include: ["test/**/*.test.ts"],
          testTimeout: 15_000,
        },
      },
      {
        resolve: { alias: { vite: "vite-lowest" } },
        test: {
          name: "vite-lowest",
          include: ["test/**/*.test.ts"],
          testTimeout: 15_000,
        },
      },
    ],
  },
});
