import type { HtmlTagDescriptor } from "vite";

/** Passed to `ejs.render` unchanged. See the EJS documentation for all options. */
export type EjsOptions = {
  async?: boolean;
  delimiter?: string;
  openDelimiter?: string;
  closeDelimiter?: string;
  includer?: (
    originalPath: string,
    parsedPath: string
  ) => { filename?: string; template?: string } | undefined;
  [option: string]: unknown;
};

/** Passed to `html-minifier-terser` unchanged. See its documentation for all options. */
export type MinifyOptions = Record<string, unknown>;

export type InjectOptions = {
  /** Variables for the EJS template. */
  data?: Record<string, unknown>;
  /** Tags for Vite to insert. */
  tags?: HtmlTagDescriptor[];
  ejsOptions?: EjsOptions;
};

export type PageOptions = {
  /**
   * Output path relative to `build.outDir`, for example `admin/index.html`.
   *
   * @default "index.html"
   */
  filename?: string;
  /**
   * Template path relative to Vite's root. It may be outside the root.
   *
   * @default "index.html"
   */
  template?: string;
  /** Module script for this page, from Vite's root. Defaults to the top-level `entry`. */
  entry?: string;
  injectOptions?: InjectOptions;
};

export type HtmlPluginOptions = {
  /** Pages of a multi-page app. Without it, there is one page made from `template`. */
  pages?: PageOptions[];
  /**
   * Module script from Vite's root. It replaces the module scripts in the template.
   *
   * Without it the template keeps its scripts. A single page that has none gets `/src/main.ts` if that file exists.
   */
  entry?: string;
  /**
   * Template path relative to Vite's root. It may be outside the root.
   *
   * @default "index.html"
   */
  template?: string;
  /** Data, tags and EJS options for the single page and for discovered pages. */
  inject?: InjectOptions;
  /**
   * Minify the built HTML with `html-minifier-terser`.
   *
   * @default true
   */
  minify?: boolean | MinifyOptions;
  /**
   * Pass the variables from `.env` files to the templates.
   *
   * @default true
   */
  env?: boolean;
  /**
   * Also turn the HTML files under Vite's root into pages, like the core plugin does.
   *
   * @default false
   */
  discoverPages?: boolean;
  /**
   * Log the pages and the scripts that `entry` removed.
   *
   * @default false
   */
  verbose?: boolean;
};

export const HTML_PLUGIN_OPTION_NAMES = [
  "pages",
  "entry",
  "template",
  "inject",
  "minify",
  "env",
  "discoverPages",
  "verbose",
] as const satisfies readonly (keyof HtmlPluginOptions)[];

export const PAGE_OPTION_NAMES = [
  "filename",
  "template",
  "entry",
  "injectOptions",
] as const satisfies readonly (keyof PageOptions)[];

export const INJECT_OPTION_NAMES = [
  "data",
  "tags",
  "ejsOptions",
] as const satisfies readonly (keyof InjectOptions)[];
