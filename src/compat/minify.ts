import type { Plugin, ResolvedConfig } from "vite";
import { PLUGIN_NAME, pluginError, prefixed } from "../messages";
import { loadOptionalPeer } from "./load-peer";
import type { MinifyOptions } from "./options";

/** The preset of vite-plugin-html 3. */
const DEFAULT_OPTIONS: MinifyOptions = {
  collapseWhitespace: true,
  keepClosingSlash: true,
  removeComments: true,
  removeRedundantAttributes: true,
  removeScriptTypeAttributes: true,
  removeStyleLinkTypeAttributes: true,
  useShortDoctype: true,
  minifyCSS: true,
};

const INSTALL = "Run: npm install -D html-minifier-terser";

export const createMinifyPlugin = (
  minify: boolean | MinifyOptions | undefined
): Plugin => {
  let config: ResolvedConfig;
  return {
    name: `${PLUGIN_NAME}:minify`,
    enforce: "pre",
    apply: "build",
    configResolved(resolvedConfig) {
      config = resolvedConfig;
    },
    generateBundle: {
      order: "post",
      async handler(_options, bundle) {
        if (minify === false) return;
        const pages = Object.values(bundle).filter(
          (output) =>
            output.type === "asset" && output.fileName.endsWith(".html")
        );
        if (pages.length === 0) return;
        const minifier = await loadOptionalPeer(
          "html-minifier-terser",
          () => import("html-minifier-terser")
        );
        if (!minifier) {
          if (minify !== undefined) {
            throw pluginError(
              `minify needs the package "html-minifier-terser". ${INSTALL}`
            );
          }
          config.logger.warnOnce(
            prefixed(
              `The HTML was not minified, because "html-minifier-terser" is not installed. ${INSTALL}, or set minify: false.`
            )
          );
          return;
        }
        const options = typeof minify === "object" ? minify : DEFAULT_OPTIONS;
        for (const page of pages) {
          if (page.type !== "asset") continue;
          page.source = await minifier.minify(
            Buffer.from(page.source).toString("utf8"),
            options
          );
        }
      },
    },
  };
};
