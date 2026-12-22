import { existsSync } from "node:fs";
import path from "node:path";
import { normalizePath, type Plugin, type ResolvedConfig } from "vite";
import { renderEjs } from "./compat/ejs";
import { hasModuleScript, replaceEntry } from "./compat/entry";
import { listPrivateKeys, readEnvFiles } from "./compat/env";
import { createMinifyPlugin } from "./compat/minify";
import {
  HTML_PLUGIN_OPTION_NAMES,
  INJECT_OPTION_NAMES,
  PAGE_OPTION_NAMES,
  type HtmlPluginOptions,
  type InjectOptions,
  type PageOptions,
} from "./compat/options";
import {
  discoverPages as findHtmlFiles,
  type DiscoveryRoot,
} from "./discovery";
import { createEngine } from "./engine";
import { assertKnownOptions, pluginError } from "./messages";

export type {
  EjsOptions,
  HtmlPluginOptions,
  InjectOptions,
  MinifyOptions,
  PageOptions,
} from "./compat/options";

const DEFAULT_ENTRY = "/src/main.ts";
const DEFAULT_PAGE = "index.html";

type ListedPage = PageOptions & { file: string; filename: string };

const resolveTemplate = (root: string, template: string) => {
  const fromRoot = path.join(root, template);
  const file =
    path.isAbsolute(template) && !existsSync(fromRoot) ? template : fromRoot;
  if (!existsSync(file)) {
    throw pluginError(`The template ${normalizePath(file)} does not exist.`);
  }
  return normalizePath(path.resolve(file));
};

const parseFilename = (filename: string) => {
  const outputPath = path.posix.normalize(
    normalizePath(filename).replace(/^\/+/, "")
  );
  if (outputPath.startsWith("..") || !outputPath.endsWith(".html")) {
    throw pluginError(
      `The filename "${filename}" must be a .html path inside build.outDir.`
    );
  }
  return outputPath;
};

const listPages = (root: string, pages: readonly PageOptions[]) => {
  const listed: ListedPage[] = [];
  for (const page of pages) {
    const { filename = DEFAULT_PAGE, template = DEFAULT_PAGE } = page;
    const file = resolveTemplate(root, template);
    const other = listed.find((candidate) => candidate.file === file);
    if (other) {
      throw pluginError(
        `The template "${template}" is used by both ${other.filename} and ${filename}. Give each page its own template, and share the common part with an EJS include.`
      );
    }
    listed.push({ ...page, file, filename: parseFilename(filename) });
  }
  return listed;
};

const assertInjectOptions = (
  label: string,
  inject: InjectOptions | undefined
) =>
  assertKnownOptions(label, inject ?? {}, INJECT_OPTION_NAMES, {
    injectData: 'It was renamed. Use "data".',
    injectOptions: 'It was renamed. Use "data", "tags" and "ejsOptions".',
    ejsOption: 'Did you mean "ejsOptions"?',
  });

/**
 * A replacement for `createHtmlPlugin` of `vite-plugin-html` 3, with the same options.
 *
 * Templates are rendered with EJS, so install `ejs`, and `html-minifier-terser` unless `minify` is `false`.
 *
 * @example
 * ```ts
 * import { defineConfig } from "vite";
 * import { createHtmlPlugin } from "vite-plugin-multi-html/compat";
 *
 * export default defineConfig({
 *   plugins: [
 *     createHtmlPlugin({
 *       entry: "src/main.ts",
 *       inject: { data: { title: "My app" } },
 *     }),
 *   ],
 * });
 * ```
 *
 * @throws If an option is unknown or two pages share a template.
 */
export const createHtmlPlugin = (options: HtmlPluginOptions = {}): Plugin[] => {
  assertKnownOptions("createHtmlPlugin", options, HTML_PLUGIN_OPTION_NAMES);
  const {
    pages = [],
    entry,
    template = DEFAULT_PAGE,
    inject = {},
    minify,
    env = true,
    discoverPages = false,
    verbose = false,
  } = options;
  assertInjectOptions("inject", inject);
  for (const page of pages) {
    const { filename = DEFAULT_PAGE } = page;
    assertKnownOptions(`the page ${filename}`, page, PAGE_OPTION_NAMES, {
      inject: 'Use "injectOptions".',
      data: 'Use "injectOptions.data".',
    });
    assertInjectOptions(`injectOptions of ${filename}`, page.injectOptions);
  }

  const isSinglePage = pages.length === 0;
  const pageOptions = isSinglePage
    ? [{ template, injectOptions: inject }]
    : pages;
  let listed: ListedPage[] = [];
  let envData: Record<string, string> | undefined;

  const findPages = (directories: DiscoveryRoot) => {
    listed = listPages(directories.root, pageOptions);
    const listedSources = listed.map(({ file, filename }) => ({
      file,
      outputPath: filename,
    }));
    if (!discoverPages) return { pages: listedSources, skipped: [] };
    const listedFiles = new Set(listed.map(({ file }) => file));
    const found = findHtmlFiles(directories, {});
    return {
      pages: [
        ...listedSources,
        ...found.pages
          .filter((file) => !listedFiles.has(file))
          .map((file) => ({
            file,
            outputPath: normalizePath(path.relative(directories.root, file)),
          })),
      ],
      skipped: found.skipped.filter((file) => !listedFiles.has(file)),
    };
  };

  const loadEnvData = (
    config: ResolvedConfig,
    warn: (message: string) => void
  ) => {
    if (!env) return {};
    if (envData) return envData;
    envData = readEnvFiles(config);
    const privateKeys = listPrivateKeys(envData, config.envPrefix);
    if (privateKeys.length > 0) {
      warn(
        `Templates can read these variables from .env files, although they do not have a public prefix: ${privateKeys.join(", ")}. Set env: false to turn this off.`
      );
    }
    return envData;
  };

  const engine = createEngine({
    cleanUrls: false,
    verbose,
    historyFallback: isSinglePage && !discoverPages,
    findPages,
    render: async ({ html, file, page, config, addDependency, warn }) => {
      const options = listed.find((candidate) => candidate.file === file);
      const {
        data,
        tags,
        ejsOptions = {},
      } = options ? (options.injectOptions ?? {}) : inject;
      if (!isSinglePage && !discoverPages && Object.keys(inject).length > 0) {
        warn(
          '"inject" is not used, because "pages" is set. Use "injectOptions" of each page.'
        );
      }
      const rendered = await renderEjs({
        html,
        file,
        root: config.root,
        data: {
          ...config.env,
          ...config.define,
          ...loadEnvData(config, warn),
          ...data,
        },
        ejsOptions,
        addDependency,
      });

      const needsDefaultEntry = () =>
        isSinglePage &&
        !hasModuleScript(rendered) &&
        existsSync(path.join(config.root, DEFAULT_ENTRY));
      const pageEntry = options && (options.entry ?? entry);
      const selectedEntry =
        pageEntry ??
        (options && needsDefaultEntry() ? DEFAULT_ENTRY : undefined);
      if (selectedEntry === undefined) return { html: rendered, tags };

      const replaced = replaceEntry(rendered, selectedEntry);
      if (verbose && replaced.removed.length > 0) {
        warn(
          `These scripts were removed from ${page.path}, because "entry" is set:\n${replaced.removed.join("\n")}`
        );
      }
      return { html: replaced.html, tags };
    },
  });

  return [createMinifyPlugin(minify), engine];
};
