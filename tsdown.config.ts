import { defineConfig } from "tsdown";

export default defineConfig({
  entry: ["src/index.ts", "src/compat.ts"],
  format: ["esm", "cjs"],
  dts: true,
  clean: true,
  // Node >= 22 supports ES2024
  target: "node22",
  platform: "node",
});
