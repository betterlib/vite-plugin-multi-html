import path from "node:path";
import { normalizePath, type FilterPattern, type Plugin } from "vite";
import { discoverPages } from "./discovery";
import { createEngine } from "./engine";
import { assertKnownOptions, pluginError } from "./messages";
import { outputPathOf, type Page } from "./page";
import {
  parseVariables,
  renderTemplate,
  type UndefinedVariables,
  type Variables,
} from "./template";

export type { Page, UndefinedVariables, Variables };
export type { VariableValue } from "./template";

export type MultiHtmlOptions = {
  /**
   * Values for `<%= key %>` (escaped) and `<%- key %>` (raw).
   *
   * A function is called for each page and must be synchronous. Its result is the complete set for that page.
   */
  variables?: Variables | ((context: { page: Page }) => Variables);
  /** Only matching HTML files become pages, `partials` and `_` names included. Relative patterns start at Vite's root. */
  include?: FilterPattern;
  /** Matching HTML files do not become pages. Relative patterns start at Vite's root. */
  exclude?: FilterPattern;
  /**
   * Leave out HTML files in `partials` directories and files or directories whose name starts with `_`.
   *
   * @default true
   */
  excludePartials?: boolean;
  /**
   * Write `account.html` as `account/index.html` and serve it at `/account/`.
   *
   * @default true
   */
  cleanUrls?: boolean;
  /**
   * What to do with a variable that is not defined, `null` or `undefined`.
   * `"warn"` and `"empty"` output an empty string.
   *
   * @default "error"
   */
  undefinedVariables?: UndefinedVariables;
  /**
   * Log the pages that were found.
   *
   * @default false
   */
  verbose?: boolean;
};

const OPTION_NAMES = [
  "variables",
  "include",
  "exclude",
  "excludePartials",
  "cleanUrls",
  "undefinedVariables",
  "verbose",
] as const satisfies readonly (keyof MultiHtmlOptions)[];

const COMPAT_HINT =
  "It belongs to vite-plugin-html. Use createHtmlPlugin from vite-plugin-multi-html/compat.";

/**
 * Turns every HTML file under Vite's root into a page.
 *
 * @example
 * ```ts
 * import { defineConfig } from "vite";
 * import multiHtml from "vite-plugin-multi-html";
 *
 * export default defineConfig({
 *   plugins: [multiHtml({ variables: { siteName: "My site" } })],
 * });
 * ```
 *
 * @throws If an option is unknown or `variables` holds an unsupported value.
 */
export const createMultiHtmlPlugin = (
  options: MultiHtmlOptions = {}
): Plugin => {
  assertKnownOptions("vite-plugin-multi-html", options, OPTION_NAMES, {
    entry: COMPAT_HINT,
    template: COMPAT_HINT,
    pages: COMPAT_HINT,
    inject: COMPAT_HINT,
    minify: COMPAT_HINT,
  });
  const {
    variables = {},
    include,
    exclude,
    excludePartials,
    cleanUrls = true,
    undefinedVariables = "error",
    verbose = false,
  } = options;
  if (!["error", "warn", "empty"].includes(undefinedVariables)) {
    throw pluginError(
      `undefinedVariables must be "error", "warn" or "empty", not ${JSON.stringify(undefinedVariables)}.`
    );
  }
  const variablesFor =
    typeof variables === "function"
      ? (page: Page) =>
          parseVariables(
            variables({ page }),
            `The variables function for ${page.path}`
          )
      : (() => {
          const shared = parseVariables(variables, "variables");
          return () => shared;
        })();

  return createEngine({
    cleanUrls,
    verbose,
    historyFallback: false,
    findPages: (directories) => {
      const { pages, skipped } = discoverPages(directories, {
        include,
        exclude,
        excludePartials,
      });
      return {
        pages: pages.map((file) => ({
          file,
          outputPath: outputPathOf(
            normalizePath(path.relative(directories.root, file)),
            cleanUrls
          ),
        })),
        skipped,
      };
    },
    render: async ({ html, file, page, config, addDependency, warn }) => ({
      html: renderTemplate({
        html,
        file,
        root: config.root,
        variables: variablesFor(page),
        undefinedVariables,
        addDependency,
        warn,
      }),
    }),
  });
};

export default createMultiHtmlPlugin;
