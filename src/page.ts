import { existsSync, readdirSync } from "node:fs";
import path from "node:path";
import { normalizePath } from "vite";
import { pluginError } from "./messages";

export type Page = {
  /** Source path relative to Vite's root, for example `guide/index.html`. Use this to tell pages apart. */
  readonly path: string;
  /** `path` without `.html`, for example `guide/index`. */
  readonly name: string;
  /** URL path including `base`, percent-encoded, for example `/guide/`. */
  readonly url: string;
  /** Output path relative to `build.outDir`, for example `guide/index.html`. */
  readonly outputPath: string;
  /** Whether the source file is an `index.html`. */
  readonly isIndex: boolean;
};

export type PageSource = {
  /** Absolute path with forward slashes. */
  file: string;
  /** Output path relative to `build.outDir`. */
  outputPath: string;
};

export const withoutHtmlExtension = (file: string) =>
  file.replace(/\.html$/, "");

export const encodePath = (pathname: string) =>
  encodeURI(pathname).replace(/[?#]/g, encodeURIComponent);

const isRelativeBase = (base: string) => base === "" || base === "./";

const basePathOf = (base: string) =>
  isRelativeBase(base) ? "/" : new URL(base, "http://localhost").pathname;

export const outputPathOf = (pagePath: string, cleanUrls: boolean) => {
  const fileName = path.posix.basename(pagePath);
  // Static hosts look for a file named exactly 404.html.
  const keepsName = fileName === "index.html" || fileName === "404.html";
  return !cleanUrls || keepsName
    ? pagePath
    : `${withoutHtmlExtension(pagePath)}/index.html`;
};

export const createPage = (
  { file, outputPath }: PageSource,
  { root, base }: { root: string; base: string }
): Page => {
  const pagePath = normalizePath(path.relative(root, file));
  return {
    path: pagePath,
    name: withoutHtmlExtension(pagePath),
    url:
      basePathOf(base) +
      encodePath(outputPath.replace(/(^|\/)index\.html$/, "$1")),
    outputPath,
    isIndex: path.posix.basename(pagePath) === "index.html",
  };
};

const firstSegment = (file: string) => file.split("/", 1)[0].toLowerCase();

export const assertNoCollisions = (
  sources: readonly PageSource[],
  { root, publicDir }: { root: string; publicDir: string | undefined }
) => {
  const display = (file: string) => normalizePath(path.relative(root, file));
  const byOutput = new Map<string, PageSource>();
  // This runs for every navigation in dev, so most pages are ruled out without a file system call.
  const publicNames = new Set(
    publicDir !== undefined && existsSync(publicDir)
      ? readdirSync(publicDir).map(firstSegment)
      : []
  );
  for (const source of sources) {
    const { file, outputPath } = source;
    const other = byOutput.get(outputPath);
    if (other) {
      throw pluginError(
        `${display(other.file)} and ${display(file)} are both written to ${outputPath}. Rename one of them.`
      );
    }
    byOutput.set(outputPath, source);

    if (publicDir === undefined) continue;
    for (const taken of new Set([outputPath, display(file)])) {
      if (!publicNames.has(firstSegment(taken))) continue;
      const publicFile = normalizePath(path.join(publicDir, taken));
      if (publicFile !== file && existsSync(publicFile)) {
        throw pluginError(
          `${display(file)} conflicts with ${display(publicFile)} in publicDir. Rename one of them.`
        );
      }
    }
  }
};
