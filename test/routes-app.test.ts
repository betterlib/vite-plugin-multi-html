import path from "node:path";
import { expect, it, describe } from "vitest";
import { loadEnv } from "vite";
import multiHtml, { type MultiHtmlOptions } from "../src/index";
import {
  buildSite,
  createSite,
  fixture,
  references,
  startDev,
  startPreview,
  type Site,
} from "./helpers";

const configFor = (site: Site, options: MultiHtmlOptions = {}) => {
  const env = loadEnv("production", site.directory, "VITE_");
  return {
    base: "./",
    root: "routes",
    build: { outDir: "../build", emptyOutDir: true },
    plugins: [
      multiHtml({
        variables: {
          lang: env.VITE_LANG,
          name: env.VITE_NAME,
          description: env.VITE_DESCRIPTION,
        },
        ...options,
      }),
    ],
  };
};

const PAGES = ["/", "/account/", "/account_setting/", "/main/", "/setting/"];

describe("an app with its root in routes, a relative base and relative asset paths", () => {
  it("builds every page with its variables and working asset paths", async () => {
    const site = createSite({}, { copyFrom: fixture("routes-app") });
    const { warnings } = await buildSite(site, configFor(site));
    const files = site.list("build");
    expect(files.filter((file) => file.endsWith(".html"))).toEqual([
      "account/index.html",
      "account_setting/index.html",
      "index.html",
      "main/index.html",
      "setting/index.html",
    ]);
    for (const file of files.filter((name) => name.endsWith(".html"))) {
      const html = site.read(`build/${file}`);
      expect(html).toContain('<html lang="ja">');
      expect(html).toContain("<title>Voice &amp; Chat</title>");
      const urls = references(html).filter((url) => !url.endsWith("/"));
      expect(urls.length).toBeGreaterThanOrEqual(2);
      for (const url of urls) {
        expect(files).toContain(path.posix.join(path.posix.dirname(file), url));
      }
    }
    expect(warnings).toEqual([]);
  });

  it("serves the same pages in dev, with the HMR client and working asset paths", async () => {
    const site = createSite({}, { copyFrom: fixture("routes-app") });
    const dev = await startDev(site, configFor(site));
    for (const url of PAGES) {
      const page = await dev.get(url);
      expect(page.status).toBe(200);
      expect(page.text).toContain("/@vite/client");
      expect(page.text).toContain('<html lang="ja">');
      for (const reference of references(page.text).filter(
        (item) => !item.endsWith("/")
      )) {
        const asset = await dev.get(
          new URL(reference, `http://site${url}`).pathname,
          { accept: "*/*" }
        );
        expect([reference, asset.status]).toEqual([reference, 200]);
        expect(asset.type).not.toContain("text/html");
      }
    }
    expect(dev.errors()).toEqual([]);
    expect(dev.warnings()).toEqual([]);
  });

  it("picks up a page added without a config change, in dev and in the build", async () => {
    const site = createSite({}, { copyFrom: fixture("routes-app") });
    const dev = await startDev(site, configFor(site));
    expect((await dev.get("/help/")).status).toBe(404);
    site.write(
      "routes/help.html",
      '<html lang="<%- lang %>"><body><%= name %></body></html>'
    );
    const page = await dev.get("/help/");
    expect(page.status).toBe(200);
    expect(page.text).toContain('<html lang="ja">');
    expect(page.text).toContain("Voice &amp; Chat");
    await buildSite(site, configFor(site));
    expect(site.read("build/help/index.html")).toContain("Voice &amp; Chat");
  });

  it("previews the build at the same URLs", async () => {
    const site = createSite({}, { copyFrom: fixture("routes-app") });
    await buildSite(site, configFor(site));
    const preview = await startPreview(site, configFor(site));
    for (const url of PAGES) {
      const page = await preview.get(url);
      expect(page.status).toBe(200);
      expect(page.text).toContain("<title>Voice &amp; Chat</title>");
    }
  });
});
