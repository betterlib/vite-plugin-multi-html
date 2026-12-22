import { realpathSync, statSync } from "node:fs";
import { readFile } from "node:fs/promises";
import type { IncomingMessage, ServerResponse } from "node:http";
import path from "node:path";
import * as vite from "vite";
import {
  normalizePath,
  type Connect,
  type HtmlTagDescriptor,
  type Plugin,
  type ProxyOptions,
  type ResolvedConfig,
  type UserConfig,
} from "vite";
import { rebaseAssetReferences } from "./asset-references";
import type { DiscoveryRoot } from "./discovery";
import { PLUGIN_NAME, pluginError, prefixed } from "./messages";
import {
  assertNoCollisions,
  createPage,
  encodePath,
  withoutHtmlExtension,
  type Page,
  type PageSource,
} from "./page";
import { resolveUrl } from "./url";

type Input = string | string[] | Record<string, string>;
type RenderBuiltUrl = NonNullable<
  NonNullable<UserConfig["experimental"]>["renderBuiltUrl"]
>;

export type RenderContext = {
  html: string;
  file: string;
  page: Page;
  config: ResolvedConfig;
  /** Reloads the page in dev when this file changes. */
  addDependency: (file: string) => void;
  warn: (message: string) => void;
};

export type EngineOptions = {
  cleanUrls: boolean;
  verbose: boolean;
  /** Serves the only page for unknown navigations, for client-side routing. */
  historyFallback: boolean;
  findPages: (directories: DiscoveryRoot) => {
    pages: PageSource[];
    /** Files to list in the warning about pages that were left out. */
    skipped: string[];
  };
  render: (context: RenderContext) => Promise<{
    html: string;
    tags?: HtmlTagDescriptor[];
  }>;
};

/** A source with everything that depends only on its location. */
type SitePage = PageSource & {
  /** Path relative to root. It starts with ../ outside root. */
  path: string;
  isInRoot: boolean;
  /** Vite cannot emit HTML for a source outside root, so such a page is built under its output path. */
  buildId: string;
};

const locatePage = (
  { file, outputPath }: PageSource,
  root: string
): SitePage => {
  const isInRoot = isInside(root, file);
  return {
    file,
    outputPath,
    path: normalizePath(path.relative(root, file)),
    isInRoot,
    buildId: isInRoot ? file : path.posix.join(root, outputPath),
  };
};

const createSite = (sources: readonly PageSource[] = [], root = "") => {
  const pages = sources.map((source) => locatePage(source, root));
  const indexBy = (key: "file" | "path" | "outputPath") =>
    new Map(pages.map((page) => [page[key], page]));
  return {
    pages,
    byFile: indexBy("file"),
    byPath: indexBy("path"),
    byOutput: indexBy("outputPath"),
    virtual: new Map(
      pages.filter((page) => !page.isInRoot).map((page) => [page.buildId, page])
    ),
  };
};

const MODULE_QUERY = /[?&](?:html-proxy|import)(?:[&=]|$)/;

/** Vite's own paths, and forms that would leave the directory they are looked up in. */
const NOT_A_PAGE_PATH = /^\/(?:@(?:vite|id|fs)\/|\/)|\\|\0/;

const isFile = (file: string) =>
  statSync(file, { throwIfNoEntry: false })?.isFile() ?? false;

const isRelativeBase = (base: string | undefined) =>
  base === "" || base === "./";

const isInside = (directory: string, file: string) =>
  file.startsWith(directory.endsWith("/") ? directory : `${directory}/`);

/** Vite may report the same file through a symbolic link or its target. */
const canonicalPath = (file: string) => {
  try {
    return normalizePath(realpathSync(file));
  } catch {
    return normalizePath(file);
  }
};

const isProxied = (
  url: string,
  proxy: Record<string, string | ProxyOptions> | undefined
) =>
  Object.keys(proxy ?? {}).some((context) =>
    context.startsWith("^")
      ? new RegExp(context).test(url)
      : url.startsWith(context)
  );

/** Returns the decoded path without `base`, or undefined if the request cannot be for a page. */
const parseNavigation = (
  req: IncomingMessage,
  { base, proxy }: { base: string; proxy: Parameters<typeof isProxied>[1] }
) => {
  const url = req.url ?? "/";
  if (req.method !== "GET" && req.method !== "HEAD") return undefined;
  if (MODULE_QUERY.test(url) || isProxied(url, proxy)) return undefined;
  const queryStart = url.indexOf("?");
  const encoded = queryStart === -1 ? url : url.slice(0, queryStart);
  if (!encoded.startsWith(base)) return undefined;
  const pathname = (() => {
    try {
      return `/${decodeURIComponent(encoded.slice(base.length))}`;
    } catch {
      return undefined;
    }
  })();
  if (pathname === undefined || NOT_A_PAGE_PATH.test(pathname)) {
    return undefined;
  }
  const lastSegment = pathname.slice(pathname.lastIndexOf("/") + 1);
  if (lastSegment.includes(".") && !lastSegment.endsWith(".html")) {
    return undefined;
  }
  return {
    pathname,
    search: queryStart === -1 ? "" : url.slice(queryStart),
    acceptsFallback:
      !lastSegment.includes(".") &&
      (req.headers.accept?.includes("text/html") ?? false),
  };
};

const redirect = (res: ServerResponse, location: string) => {
  res.writeHead(302, { Location: location, "Cache-Control": "no-store" });
  res.end();
};

const mergeInput = (
  existing: Input | undefined,
  additions: readonly { name: string; id: string; file: string }[],
  root: string
): Input => {
  const canonicalInput = (value: string) =>
    canonicalPath(path.resolve(root, value));
  if (Array.isArray(existing)) {
    const listed = new Set(existing.map(canonicalInput));
    return [
      ...existing,
      ...additions
        .filter(({ file }) => !listed.has(canonicalPath(file)))
        .map(({ id }) => id),
    ];
  }
  const merged: Record<string, string> =
    typeof existing === "string"
      ? { [path.parse(existing).name]: existing }
      : { ...existing };
  const listed = new Set(Object.values(merged).map(canonicalInput));
  for (const { name, id, file } of additions) {
    if (listed.has(canonicalPath(file))) continue;
    if (Object.hasOwn(merged, name)) {
      throw pluginError(
        `The input name "${name}" is used by both ${merged[name]} and ${normalizePath(path.relative(root, file))}. Rename the entry in your Vite config.`
      );
    }
    merged[name] = id;
  }
  return merged;
};

export const createEngine = ({
  cleanUrls,
  verbose,
  historyFallback,
  findPages,
  render,
}: EngineOptions): Plugin => {
  let directories: DiscoveryRoot | undefined;
  let config: ResolvedConfig;
  let site = createSite();
  let skipped: string[] = [];
  let fallbackAllowed = historyFallback;
  let watch = (file: string) => void file;
  const dependencies = new Map<string, Set<string>>();

  const refreshPages = () => {
    if (!directories) return;
    const found = findPages(directories);
    assertNoCollisions(found.pages, directories);
    site = createSite(found.pages, directories.root);
    skipped = found.skipped;
  };

  const findPage = (id: string) => {
    const file = normalizePath(id);
    const known =
      (config.command === "build" ? site.virtual.get(file) : undefined) ??
      site.byFile.get(file);
    if (known) return known;
    const canonical = canonicalPath(file);
    return site.pages.find((page) => canonicalPath(page.file) === canonical);
  };

  const changesDirectory = (page: SitePage) =>
    path.posix.dirname(page.path) !== path.posix.dirname(page.outputPath);

  const warn = (message: string) => config.logger.warnOnce(prefixed(message));

  /** Vite's dev server answers with any HTML file under root, but the build only has pages. */
  const warnIfNotAPage = (pathname: string) => {
    const served = [pathname, `${pathname}.html`, `${pathname}index.html`].find(
      (candidate) =>
        candidate.endsWith(".html") && isFile(path.join(config.root, candidate))
    );
    if (served) {
      warn(
        `${served} is not a page. Vite serves the file in dev, but the build will not contain it.`
      );
    }
  };

  const rebaseReferences = (html: string, source: SitePage) => {
    const { root } = config;
    const sourceDirectory = path.posix.dirname(source.file);
    const isDepthUnknown = config.command === "serve" && fallbackAllowed;
    if (!changesDirectory(source) && !isDepthUnknown) return html;
    return rebaseAssetReferences({
      html,
      sourceDirectory,
      rebase: (file) => {
        if (config.command === "serve") {
          return isInside(root, file)
            ? `/${encodePath(path.posix.relative(root, file))}`
            : encodePath(path.posix.join("/@fs/", file));
        }
        const relative = path.posix.relative(
          path.posix.dirname(source.buildId),
          file
        );
        return encodePath(
          relative.startsWith(".") ? relative : `./${relative}`
        );
      },
      onUnresolved: (reference) =>
        warn(
          `"${reference}" in ${source.path} is not resolved by Vite, so the browser will request it relative to ${createPage(source, config).url}. Use a path that starts with "/", or fix the path.`
        ),
    });
  };

  const createRenderBuiltUrl =
    (original: RenderBuiltUrl | undefined): RenderBuiltUrl =>
    (fileName, context) => {
      const result = original?.(fileName, context);
      const isDecided =
        typeof result === "string" ||
        (result !== undefined &&
          (result.runtime !== undefined || result.relative === false));
      if (isDecided || context.hostType !== "html") return result;
      const source = site.byPath.get(context.hostId);
      if (!source) return result;
      const relative = path.posix.relative(
        path.posix.dirname(source.outputPath),
        fileName
      );
      return relative.startsWith(".") ? relative : `./${relative}`;
    };

  const createNavigationMiddleware = ({
    resolve,
    onPage,
    proxy,
  }: {
    resolve: (pathname: string) => ReturnType<typeof resolveUrl>;
    onPage: (req: IncomingMessage, outputPath: string, search: string) => void;
    proxy: Parameters<typeof isProxied>[1];
  }): Connect.NextHandleFunction => {
    const { base } = config;
    return (req, res, next) => {
      const navigation = parseNavigation(req, { base, proxy });
      if (!navigation) return next();
      const { pathname, search, acceptsFallback } = navigation;
      try {
        refreshPages();
      } catch (error) {
        return next(error);
      }
      const resolution = resolve(pathname);
      if (resolution?.kind === "redirect") {
        if (resolution.missingInBuild) {
          warn(
            `${pathname} was redirected to ${resolution.pathname}. The build has no file at ${pathname}, so link to ${resolution.pathname} instead.`
          );
        }
        return redirect(
          res,
          base + encodePath(resolution.pathname.slice(1)) + search
        );
      }
      if (resolution) onPage(req, resolution.outputPath, search);
      else if (fallbackAllowed && acceptsFallback) {
        onPage(req, "index.html", search);
      }
      next();
    };
  };

  return {
    name: PLUGIN_NAME,
    enforce: "pre",

    config: {
      order: "post",
      handler(userConfig, env) {
        const root = normalizePath(
          path.resolve(userConfig.root ?? process.cwd())
        );
        const { publicDir = "public", appType, base } = userConfig;
        directories = {
          root,
          outDir: "",
          publicDir: publicDir
            ? normalizePath(path.resolve(root, publicDir))
            : undefined,
        };
        fallbackAllowed =
          historyFallback && (appType === undefined || appType === "spa");
        return {
          ...(appType === undefined && { appType: "mpa" as const }),
          ...(env.command === "build" &&
            isRelativeBase(base) && {
              experimental: {
                renderBuiltUrl: createRenderBuiltUrl(
                  userConfig.experimental?.renderBuiltUrl
                ),
              },
            }),
        };
      },
    },

    // The top-level input would also reach SSR environments, so only the client gets the pages.
    configEnvironment(name, options, env) {
      if (name !== "client" || !directories) return;
      const isPageBuild =
        !env.isPreview && !env.isSsrBuild && !options.build?.lib;
      if (!isPageBuild) {
        directories = undefined;
        return;
      }
      const { root } = directories;
      directories = {
        ...directories,
        outDir: normalizePath(
          path.resolve(root, options.build?.outDir ?? "dist")
        ),
      };
      refreshPages();
      if (site.pages.length === 0) return;

      const build = (options.build ??= {});
      const bundlerOptions = build.rolldownOptions ?? build.rollupOptions;
      const { input: topLevelInput } = options as { input?: Input };
      const input = mergeInput(
        (bundlerOptions?.input as Input | undefined) ?? topLevelInput,
        site.pages.map((page) => ({
          name: withoutHtmlExtension(
            page.isInRoot ? page.path : page.outputPath
          ),
          id: page.buildId,
          file: page.file,
        })),
        root
      );
      const key =
        "rolldownVersion" in vite ? "rolldownOptions" : "rollupOptions";
      build[key] = { ...bundlerOptions, input };
    },

    configResolved(resolvedConfig) {
      config = resolvedConfig;
      if (!directories) return;
      if (skipped.length > 0) {
        const { root } = directories;
        const list = skipped
          .map((file) => `  ${normalizePath(path.relative(root, file))}`)
          .join("\n");
        config.logger.warn(
          prefixed(
            `These HTML files are not pages, because they are in "partials" or their path has a name starting with "_":\n${list}\nAdd them to "exclude" to hide this message, or set excludePartials: false to make them pages.`
          )
        );
      }
      if (site.pages.length === 0) {
        config.logger.warn(
          prefixed(`No HTML pages were found in ${directories.root}.`)
        );
      }
      if (verbose) {
        const list = site.pages
          .map((source) => createPage(source, config))
          .map((page) => `  ${page.path} -> ${page.url} (${page.outputPath})`)
          .join("\n");
        config.logger.info(prefixed(`${site.pages.length} page(s):\n${list}`));
      }
    },

    configureServer(server) {
      const targets = new WeakMap<IncomingMessage, string>();
      watch = (file) => {
        if (!isInside(config.root, file)) server.watcher.add(file);
      };
      server.middlewares.use(
        createNavigationMiddleware({
          proxy: config.server.proxy,
          resolve: (pathname) => {
            const resolution = resolveUrl(pathname, {
              cleanUrls,
              exists: (outputPath) => site.byOutput.has(outputPath),
            });
            if (!resolution) warnIfNotAPage(pathname);
            return resolution;
          },
          onPage: (req, outputPath, search) => {
            const page = site.byOutput.get(outputPath);
            if (!page) return;
            if (!page.isInRoot) {
              // The raw /@fs/ middleware must not see this URL, so it is only set later.
              targets.set(req, encodePath(path.posix.join("/@fs/", page.file)));
              return;
            }
            const url = encodePath(page.path);
            targets.set(req, `/${url}`);
            req.url = config.base + url + search;
          },
        })
      );
      // Runs after Vite's HTML fallback, which may have replaced the URL.
      return () => {
        server.middlewares.use((req, _res, next) => {
          const target = targets.get(req);
          if (target !== undefined) req.url = target;
          next();
        });
      };
    },

    configurePreviewServer(server) {
      const { build, environments, root } = config;
      const outDir = path.resolve(
        root,
        environments.client?.build.outDir ?? build.outDir
      );
      server.middlewares.use(
        createNavigationMiddleware({
          proxy: config.preview.proxy,
          resolve: (pathname) =>
            resolveUrl(pathname, {
              cleanUrls,
              exists: (outputPath) => {
                const file = path.resolve(outDir, outputPath);
                return file.startsWith(outDir + path.sep) && isFile(file);
              },
            }),
          onPage: (req, outputPath, search) => {
            req.url = config.base + encodePath(outputPath) + search;
          },
        })
      );
    },

    resolveId(id) {
      const file = normalizePath(id);
      if (config.command === "build" && site.virtual.has(file)) return file;
    },

    async load(id) {
      const page =
        config.command === "build" ? site.virtual.get(id) : undefined;
      if (page) return readFile(page.file, "utf8");
    },

    transformIndexHtml: {
      order: "pre",
      async handler(html, { filename }) {
        const source = findPage(filename);
        if (!source) return;
        const used = new Set<string>();
        dependencies.set(source.file, used);
        const { html: rendered, tags = [] } = await render({
          html,
          file: source.file,
          page: createPage(source, config),
          config,
          addDependency: (file) => {
            used.add(normalizePath(file));
            watch(file);
          },
          warn,
        });
        return { html: rebaseReferences(rendered, source), tags };
      },
    },

    hotUpdate({ file }) {
      if (this.environment.name !== "client") return;
      for (const page of site.pages) {
        const isAffected =
          page.file === file || dependencies.get(page.file)?.has(file);
        if (!isAffected) continue;
        // Vite's own message names the source, which its client does not match with a clean URL.
        this.environment.hot.send({
          type: "full-reload",
          path: `/${page.outputPath}`,
        });
      }
    },

    // Runs after Vite has rendered the page. Rollup only renders an unchanged page again for files added here.
    transform: {
      order: "post",
      filter: { id: /\.html$/ },
      handler(_code, id) {
        // Vite 6.0 ignores the filter and calls this for every module.
        if (config.command !== "build" || !id.endsWith(".html")) return;
        const page = findPage(id);
        for (const file of dependencies.get(page?.file ?? "") ?? []) {
          this.addWatchFile(file);
        }
      },
    },

    generateBundle: {
      order: "post",
      handler(_options, bundle) {
        const renamed = site.pages.flatMap(({ path, outputPath, isInRoot }) => {
          const asset = bundle[path];
          const isRenamed = isInRoot && path !== outputPath;
          return isRenamed && asset?.type === "asset"
            ? [{ path, outputPath, source: asset.source }]
            : [];
        });
        // All old names are removed first, because a page may take the old name of another page.
        for (const { path } of renamed) delete bundle[path];
        for (const { path, outputPath, source } of renamed) {
          if (bundle[outputPath]) {
            throw pluginError(
              `${path} is written to ${outputPath}, but another plugin already emits that file.`
            );
          }
          this.emitFile({ type: "asset", fileName: outputPath, source });
        }
      },
    },
  };
};
