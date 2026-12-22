import path from "node:path";
import { describe, expect, it } from "vitest";
import type { Plugin } from "vite";
import * as vite from "vite";
import multiHtml from "../src/index";
import { buildSite, createSite, startDev } from "./helpers";

const page = (text: string) =>
  `<!doctype html><html><head></head><body>${text}</body></html>`;

describe("page discovery", () => {
  it("builds nested pages and leaves out partials, dependencies, publicDir and outDir", async () => {
    const site = createSite({
      "index.html": page("home"),
      "guide/index.html": page("guide"),
      "guide/setup.html": page("setup"),
      "partials/header.html": "<header></header>",
      "guide/partials/note.html": "<p></p>",
      "_draft.html": page("draft"),
      "_drafts/next.html": page("next"),
      "node_modules/pkg/demo.html": page("dependency"),
      "public/static.html": page("static"),
      "out/old.html": page("old output"),
    });
    const { warnings } = await buildSite(site, {
      plugins: [multiHtml()],
      build: { outDir: "out" },
    });
    expect(site.list("out")).toEqual([
      "guide/index.html",
      "guide/setup/index.html",
      "index.html",
      "static.html",
    ]);
    expect(warnings).toHaveLength(1);
    for (const file of [
      "_draft.html",
      "_drafts/next.html",
      "guide/partials/note.html",
      "partials/header.html",
    ]) {
      expect(warnings[0]).toContain(file);
    }
    expect(warnings[0]).not.toMatch(/demo|static|old/);
  });

  it("warns once in dev", async () => {
    const site = createSite({
      "index.html": page("home"),
      "partials/a.html": "<p></p>",
    });
    const dev = await startDev(site, { plugins: [multiHtml()] });
    await dev.get("/");
    await dev.get("/");
    expect(dev.warnings()).toHaveLength(1);
  });

  it("turns the partials convention off with excludePartials: false", async () => {
    const site = createSite({
      "index.html": page("home"),
      "_draft.html": page("draft"),
    });
    const { warnings } = await buildSite(site, {
      plugins: [multiHtml({ excludePartials: false })],
    });
    expect(site.list("dist")).toEqual(["_draft/index.html", "index.html"]);
    expect(warnings).toEqual([]);
  });

  it("lets include bring back a file that the convention leaves out", async () => {
    const site = createSite({
      "index.html": page("home"),
      "about.html": page("about"),
      "_draft.html": page("draft"),
    });
    await buildSite(site, {
      plugins: [multiHtml({ include: ["index.html", /_draft\.html$/] })],
    });
    expect(site.list("dist")).toEqual(["_draft/index.html", "index.html"]);
  });

  it("applies exclude without a warning", async () => {
    const site = createSite({
      "index.html": page("home"),
      "old/a.html": page("a"),
      "partials/a.html": "<p></p>",
    });
    const { warnings } = await buildSite(site, {
      plugins: [multiHtml({ exclude: ["old/**", "**/partials/**"] })],
    });
    expect(site.list("dist")).toEqual(["index.html"]);
    expect(warnings).toEqual([]);
  });

  it("logs the pages when verbose", async () => {
    const site = createSite({
      "index.html": page("home"),
      "about.html": page("about"),
    });
    const { infos } = await buildSite(site, {
      base: "/app/",
      plugins: [multiHtml({ verbose: true })],
    });
    expect(infos.join()).toContain(
      "about.html -> /app/about/ (about/index.html)"
    );
  });

  it("warns when there is no page", async () => {
    const site = createSite({ "main.js": "export {}" });
    const dev = await startDev(site, { plugins: [multiHtml()] });
    expect(dev.warnings().join()).toContain("No HTML pages were found");
  });
});

describe("existing build input", () => {
  const files = {
    "index.html": page("home"),
    "about.html": page("about"),
    "admin.js": "console.log('admin')",
  };

  it("keeps an object input and adds the pages", async () => {
    const site = createSite(files);
    await buildSite(site, {
      plugins: [multiHtml()],
      build: {
        rollupOptions: {
          input: {
            admin: path.join(site.directory, "admin.js"),
            home: path.join(site.directory, "index.html"),
          },
          output: { entryFileNames: "[name].js" },
        },
      },
    });
    expect(site.list("dist")).toEqual([
      "about/index.html",
      "admin.js",
      "index.html",
    ]);
  });

  it.each([
    ["a string", (file: string) => file],
    ["an array", (file: string) => [file]],
  ])("keeps %s input", async (_label, inputOf) => {
    const site = createSite(files);
    await buildSite(site, {
      plugins: [multiHtml()],
      build: {
        rollupOptions: {
          input: inputOf(path.join(site.directory, "admin.js")),
          output: { entryFileNames: "[name].js" },
        },
      },
    });
    expect(site.list("dist")).toEqual([
      "about/index.html",
      "admin.js",
      "index.html",
    ]);
  });

  it("rejects an input name that belongs to another file", async () => {
    const site = createSite(files);
    const build = buildSite(site, {
      plugins: [multiHtml()],
      build: {
        rollupOptions: {
          input: { about: path.join(site.directory, "admin.js") },
        },
      },
    });
    await expect(build).rejects.toThrow(/input name "about".*about\.html/);
  });

  it("does not add pages to an SSR build", async () => {
    const site = createSite(files);
    await buildSite(site, {
      plugins: [multiHtml()],
      build: { ssr: path.join(site.directory, "admin.js") },
    });
    expect(site.list("dist")).toEqual(["admin.mjs"]);
  });
});

it("adds pages only to the client when an app builds several environments", async () => {
  const site = createSite({
    "index.html": "<p>home</p>",
    "about.html": "<p>about</p>",
    "server.js": "export default 1",
  });
  const builder = await vite.createBuilder({
    root: site.directory,
    configFile: false,
    logLevel: "silent",
    plugins: [multiHtml()],
    builder: {},
    environments: {
      ssr: {
        build: {
          outDir: "dist/server",
          rollupOptions: { input: path.join(site.directory, "server.js") },
        },
      },
    },
  });
  await builder.build(builder.environments.client);
  await builder.build(builder.environments.ssr);
  expect(site.list("dist")).toEqual([
    "about/index.html",
    "index.html",
    expect.stringMatching(/^server\/server\.m?js$/),
  ]);
});

describe("collisions", () => {
  it.each([
    [
      "two pages with the same output",
      { "account.html": "a", "account/index.html": "b" },
      /both written to account\/index\.html/,
    ],
    [
      "a page and a public file",
      { "account.html": "a", "public/account/index.html": "b" },
      /conflicts with public\/account\/index\.html/,
    ],
  ])("rejects %s", async (_label, files, message) => {
    const site = createSite(files);
    await expect(buildSite(site, { plugins: [multiHtml()] })).rejects.toThrow(
      message
    );
  });

  it("rejects an output that another plugin emits", async () => {
    const site = createSite({ "account.html": page("a") });
    const emitter: Plugin = {
      name: "emitter",
      generateBundle() {
        this.emitFile({
          type: "asset",
          fileName: "account/index.html",
          source: "x",
        });
      },
    };
    await expect(
      buildSite(site, { plugins: [multiHtml(), emitter] })
    ).rejects.toThrow(/another plugin already emits/);
  });

  it("reports a collision that appears while dev is running", async () => {
    const site = createSite({ "account.html": page("a") });
    const dev = await startDev(site, { plugins: [multiHtml()] });
    site.write("account/index.html", page("b"));
    const response = await dev.get("/account/");
    expect(response.status).toBe(500);
    expect(response.text).toContain("both written to account/index.html");
  });
});
