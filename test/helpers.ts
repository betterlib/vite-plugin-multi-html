import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { once } from "node:events";
import http, { type IncomingMessage } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { text } from "node:stream/consumers";
import { onTestFinished, vi } from "vitest";
import * as vite from "vite";
import type { InlineConfig, Logger, PluginOption } from "vite";

export const fixture = (name: string) =>
  path.join(import.meta.dirname, "fixtures", name);

type SiteOptions = {
  copyFrom?: string;
  /** On Windows Vite serves /@fs/ assets only from the drive of the working directory. */
  onWorkingDrive?: boolean;
};

/** Creates a temporary project that is removed after the test. */
export const createSite = (
  files: Record<string, string>,
  { copyFrom, onWorkingDrive = false }: SiteOptions = {}
) => {
  const parent = onWorkingDrive
    ? path.join(import.meta.dirname, ".tmp")
    : tmpdir();
  mkdirSync(parent, { recursive: true });
  const directory = realpathSync(mkdtempSync(path.join(parent, "multi-html-")));
  onTestFinished(() =>
    rmSync(directory, { recursive: true, force: true, maxRetries: 5 })
  );
  if (copyFrom) cpSync(copyFrom, directory, { recursive: true });
  const write = (file: string, content: string) => {
    const target = path.join(directory, file);
    mkdirSync(path.dirname(target), { recursive: true });
    writeFileSync(target, content);
  };
  for (const [file, content] of Object.entries(files)) write(file, content);
  return {
    directory,
    write,
    remove: (file: string) => rmSync(path.join(directory, file)),
    read: (file: string) => readFileSync(path.join(directory, file), "utf8"),
    list: (folder: string) =>
      readdirSync(path.join(directory, folder), { recursive: true })
        .map((file) => String(file).replaceAll("\\", "/"))
        .filter((file) => statSync(path.join(directory, folder, file)).isFile())
        .sort(),
  };
};

export type Site = ReturnType<typeof createSite>;

const createRecorder = () => {
  const messages: { level: "info" | "warn" | "error"; text: string }[] = [];
  const seen = new Set<string>();
  const record = (level: "info" | "warn" | "error") => (message: string) => {
    messages.push({ level, text: message });
  };
  const logger: Logger = {
    info: record("info"),
    warn: record("warn"),
    error: record("error"),
    warnOnce: (message) => {
      if (seen.has(message)) return;
      seen.add(message);
      record("warn")(message);
    },
    clearScreen: () => {},
    hasErrorLogged: () => false,
    hasWarned: false,
  };
  const texts = (level: "info" | "warn" | "error") =>
    messages
      .filter(
        (message) =>
          message.level === level &&
          message.text.includes("[vite-plugin-multi-html]")
      )
      .map((message) => message.text);
  return { logger, texts, messages };
};

type SiteConfig = InlineConfig & { plugins: PluginOption[] };

const baseConfig = (
  site: Site,
  config: SiteConfig,
  logger: Logger
): InlineConfig => ({
  configFile: false,
  customLogger: logger,
  ...config,
  root: path.resolve(site.directory, config.root ?? "."),
});

export const buildSite = async (site: Site, config: SiteConfig) => {
  const { logger, texts } = createRecorder();
  const output = await vite.build(baseConfig(site, config, logger));
  return { output, warnings: texts("warn"), infos: texts("info") };
};

const createClient = (origin: string) => ({
  // A new connection each time, because Vite 6 reuses port 5173 and a pooled socket may belong to a closed server.
  get: async (url: string, headers: Record<string, string> = {}) => {
    const request = http.get(origin + url, {
      agent: false,
      headers: { accept: "text/html", ...headers },
    });
    const [response] = (await once(request, "response")) as [IncomingMessage];
    return {
      status: response.statusCode,
      location: response.headers.location,
      type: response.headers["content-type"],
      text: await text(response),
    };
  },
});

const originOf = (server: { httpServer: { address(): unknown } | null }) => {
  const address = server.httpServer?.address() as { port: number };
  return `http://127.0.0.1:${address.port}`;
};

export const startDev = async (site: Site, config: SiteConfig) => {
  const { logger, texts, messages } = createRecorder();
  const server = await vite.createServer({
    ...baseConfig(site, config, logger),
    server: { host: "127.0.0.1", port: 0, ...config.server },
    // The files under test have no dependencies to scan.
    optimizeDeps: { noDiscovery: true },
  });
  onTestFinished(() => server.close());
  await server.listen();
  return {
    ...createClient(originOf(server)),
    server,
    /** Changes made before a file is watched are missed, and the "ready" event of Vite 6 comes too early. */
    watched: (file: string) =>
      vi.waitFor(() => {
        const { dir, base } = path.parse(path.join(site.directory, file));
        const entries = Object.entries(server.watcher.getWatched());
        const found = entries.some(
          ([directory, names]) =>
            path.resolve(directory) === dir && names.includes(base)
        );
        if (!found) throw new Error(`${file} is not watched`);
      }, 5000),
    warnings: () => texts("warn"),
    errors: () =>
      messages.filter(({ level }) => level === "error").map(({ text }) => text),
  };
};

export const startPreview = async (site: Site, config: SiteConfig) => {
  const { logger, texts } = createRecorder();
  const server = await vite.preview({
    ...baseConfig(site, config, logger),
    preview: { host: "127.0.0.1", port: 0, ...config.preview },
  });
  onTestFinished(
    () =>
      new Promise<void>((resolve) => {
        server.httpServer.close(() => resolve());
        if ("closeAllConnections" in server.httpServer)
          server.httpServer.closeAllConnections();
      })
  );
  return { ...createClient(originOf(server)), warnings: () => texts("warn") };
};

/** The URLs in the asset attributes of a page, without the HMR client. */
export const references = (html: string) =>
  [
    ...html
      .replace(/<!--.*?-->/gs, "")
      .matchAll(/\s(?:src|href|srcset|poster)="([^"]+)"/g),
  ]
    .map((match) => match[1])
    .filter((url) => !url.includes("/@vite/client"));
