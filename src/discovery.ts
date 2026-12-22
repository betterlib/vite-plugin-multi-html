import { readdirSync, statSync } from "node:fs";
import path from "node:path";
import { createFilter, normalizePath, type FilterPattern } from "vite";

const ALWAYS_SKIPPED = new Set(["node_modules", ".git"]);

const isPartialPath = (file: string) =>
  file
    .split("/")
    .some((segment) => segment === "partials" || segment.startsWith("_"));

const isFile = (file: string) =>
  statSync(file, { throwIfNoEntry: false })?.isFile() ?? false;

export type DiscoveryOptions = {
  include?: FilterPattern;
  exclude?: FilterPattern;
  excludePartials?: boolean;
};

export type DiscoveryRoot = {
  root: string;
  outDir: string;
  publicDir: string | undefined;
};

const listHtmlFiles = ({ root, outDir, publicDir }: DiscoveryRoot) => {
  const files: string[] = [];
  const pending = [root];
  for (
    let directory = pending.pop();
    directory !== undefined;
    directory = pending.pop()
  ) {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const file = path.posix.join(directory, entry.name);
      if (entry.isDirectory()) {
        const skipped =
          ALWAYS_SKIPPED.has(entry.name) ||
          file === outDir ||
          file === publicDir;
        if (!skipped) pending.push(file);
      } else if (
        entry.name.endsWith(".html") &&
        (entry.isFile() || (entry.isSymbolicLink() && isFile(file)))
      ) {
        files.push(file);
      }
    }
  }
  return files.sort();
};

/** Finds pages under `root`. `skipped` lists the files that only the partials convention dropped. */
export const discoverPages = (
  directories: DiscoveryRoot,
  { include, exclude, excludePartials = true }: DiscoveryOptions
) => {
  const { root } = directories;
  const matches = createFilter(include, exclude, { resolve: root });
  const hasInclude = [include ?? []].flat().length > 0;
  const candidates = listHtmlFiles(directories).filter((file) => matches(file));
  const isSkipped = (file: string) =>
    excludePartials &&
    !hasInclude &&
    isPartialPath(normalizePath(path.relative(root, file)));
  return {
    pages: candidates.filter((file) => !isSkipped(file)),
    skipped: candidates.filter(isSkipped),
  };
};
