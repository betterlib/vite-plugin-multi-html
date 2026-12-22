import { describe, expect, it, onTestFinished, vi } from "vitest";
import type { HotPayload } from "vite";
import multiHtml, { type Page } from "../src/index";
import { buildSite, createSite, references, startDev } from "./helpers";

describe("variables", () => {
  it("passes the page to the function", async () => {
    const site = createSite({
      "index.html": "",
      "guide/index.html": "",
      "guide/setup.html": "",
    });
    const pages: Page[] = [];
    await buildSite(site, {
      base: "/docs/",
      plugins: [multiHtml({ variables: ({ page }) => (pages.push(page), {}) })],
    });
    expect(pages.sort((a, b) => (a.path < b.path ? -1 : 1))).toEqual([
      {
        path: "guide/index.html",
        name: "guide/index",
        url: "/docs/guide/",
        outputPath: "guide/index.html",
        isIndex: true,
      },
      {
        path: "guide/setup.html",
        name: "guide/setup",
        url: "/docs/guide/setup/",
        outputPath: "guide/setup/index.html",
        isIndex: false,
      },
      {
        path: "index.html",
        name: "index",
        url: "/docs/",
        outputPath: "index.html",
        isIndex: true,
      },
    ]);
  });

  it("names the page when the function returns something else", async () => {
    const site = createSite({ "about.html": "" });
    const build = buildSite(site, {
      plugins: [multiHtml({ variables: (() => undefined) as never })],
    });
    await expect(build).rejects.toThrow(
      /The variables function for about\.html must be an object/
    );
  });

  it("fails the build and answers 500 in dev for an undefined variable", async () => {
    const site = createSite({ "about.html": "<p>\n<%= title %></p>" });
    await expect(buildSite(site, { plugins: [multiHtml()] })).rejects.toThrow(
      /Undefined variable "title" at about\.html:2/
    );
    const dev = await startDev(site, { plugins: [multiHtml()] });
    const response = await dev.get("/about/");
    expect(response.status).toBe(500);
    expect(response.text).toContain("about.html:2");
  });

  it("rejects unknown options and points vite-plugin-html users to the compatibility layer", () => {
    expect(() => multiHtml({ pages: [] } as never)).toThrow(
      /Unknown option "pages".*vite-plugin-multi-html\/compat/
    );
    expect(() => multiHtml({ cleanUrl: true } as never)).toThrow(
      /Known options: .*cleanUrls/
    );
    expect(() => multiHtml({ undefinedVariables: "ignore" as never })).toThrow(
      /must be "error", "warn" or "empty"/
    );
  });
});

describe("partials", () => {
  const FILES = {
    "guide/setup.html":
      '<!doctype html><html><head><%- include("/partials/head") %></head><body><%- include("../partials/header.html") %></body></html>',
    "other.html": "<html><body>other</body></html>",
    "partials/head.html":
      '<title><%= title %></title><link rel="stylesheet" href="/src/style.css">',
    "partials/header.html":
      '<img src="/img/logo.svg"><script type="module" src="/src/header.js"></script>',
    "src/style.css": "body { color: red }",
    "src/header.js": "console.log('header')",
    "img/logo.svg": `<svg xmlns="http://www.w3.org/2000/svg">${"<g/>".repeat(2000)}</svg>`,
  };
  const plugins = () => [multiHtml({ variables: { title: "Setup" } })];

  it("lets Vite handle scripts, styles and images from partials", async () => {
    const site = createSite(FILES);
    await buildSite(site, { plugins: plugins() });
    const html = site.read("dist/guide/setup/index.html");
    expect(html).toContain("<title>Setup</title>");
    const urls = references(html);
    expect(urls).toHaveLength(3);
    for (const url of urls) {
      expect(url).toMatch(/^\/assets\/.+-.+\.(js|css|svg)$/);
      expect(site.list("dist")).toContain(url.slice(1));
    }
  });

  it("reloads exactly the pages that use a changed file", async () => {
    const site = createSite(FILES);
    const dev = await startDev(site, { plugins: plugins() });
    await dev.get("/guide/setup/");
    await dev.get("/other/");
    await dev.watched("partials/header.html");
    await dev.watched("other.html");
    const send = vi.spyOn(dev.server.environments.client.hot, "send");
    const reloads = () =>
      (send.mock.calls as unknown[][])
        .map(([payload]) => payload as HotPayload)
        .flatMap((payload) =>
          payload.type === "full-reload" ? [payload.path] : []
        );
    const settled = async (path: string) => {
      await vi.waitFor(() => expect(reloads()).toContain(path), {
        timeout: 5000,
      });
      return reloads();
    };

    site.write("partials/header.html", "<header>changed</header>");
    expect(await settled("/guide/setup/index.html")).not.toContain(
      "/other/index.html"
    );
    expect((await dev.get("/guide/setup/")).text).toContain(
      "<header>changed</header>"
    );

    send.mockClear();
    site.write("other.html", "<html><body>changed</body></html>");
    expect(await settled("/other/index.html")).not.toContain(
      "/guide/setup/index.html"
    );
  });

  it("rebuilds in watch mode when a partial changes", async () => {
    const site = createSite({
      "index.html": '<%- include("_part") %>',
      "_part.html": "one",
    });
    const { output } = await buildSite(site, {
      plugins: [multiHtml()],
      build: { watch: {} },
    });
    const watcher = output as { close: () => Promise<void> };
    onTestFinished(() => watcher.close());
    const isBuilt = (text: string) =>
      vi.waitFor(() => expect(site.read("dist/index.html")).toContain(text), {
        timeout: 10_000,
        interval: 100,
      });
    await isBuilt("one");
    // The watcher starts after the first build, and a change before that is missed.
    await new Promise((resolve) => setTimeout(resolve, 500));
    site.write("_part.html", "two");
    await isBuilt("two");
  });

  it("reloads a page when its missing partial is created", async () => {
    const site = createSite({
      "index.html": '<%- include("partials/late") %>',
    });
    const dev = await startDev(site, { plugins: [multiHtml()] });
    expect((await dev.get("/")).status).toBe(500);
    await dev.watched("index.html");
    const send = vi.spyOn(dev.server.environments.client.hot, "send");
    site.write("partials/late.html", "late");
    await vi.waitFor(
      () =>
        expect(send).toHaveBeenCalledWith(
          expect.objectContaining({ type: "full-reload", path: "/index.html" })
        ),
      { timeout: 5000 }
    );
    expect((await dev.get("/")).text).toContain("late");
  });
});
