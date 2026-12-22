import { describe, expect, it } from "vitest";
import multiHtml, { type MultiHtmlOptions } from "../src/index";
import {
  buildSite,
  createSite,
  references,
  startDev,
  startPreview,
} from "./helpers";

const page = (text: string, head = "") =>
  `<!doctype html><html><head>${head}</head><body>${text}</body></html>`;

const FILES = {
  "index.html": page("page:<%= id %>"),
  "account.html": page("page:<%= id %>"),
  "guide/index.html": page("page:<%= id %>"),
  "guide/first steps.html": page("page:<%= id %>"),
  "404.html": page("page:<%= id %>"),
};

const options = (cleanUrls: boolean): MultiHtmlOptions => ({
  cleanUrls,
  variables: ({ page: { name } }) => ({ id: name }),
});

const servers = async (cleanUrls: boolean, base: string) => {
  const site = createSite(FILES);
  const config = () => ({ base, plugins: [multiHtml(options(cleanUrls))] });
  const dev = await startDev(site, config());
  await buildSite(site, config());
  return { dev, preview: await startPreview(site, config()), site };
};

describe.each(["/", "/app/", "./"])("with base %s", (base) => {
  const prefix = base === "./" ? "/" : base;

  it("serves pages and redirects their other URLs, in dev and preview", async () => {
    const { dev, preview } = await servers(true, base);
    const pages = {
      "": "index",
      "index.html": "index",
      "account/": "account",
      "account/?tab=1&url=x": "account",
      "account/index.html": "account",
      "guide/": "guide/index",
      "guide/index.html?x": "guide/index",
      "guide/first%20steps/": "guide/first steps",
      "404.html": "404",
    };
    const redirects = {
      account: "account/",
      "account?tab=1": "account/?tab=1",
      "account.html?tab=1": "account/?tab=1",
      guide: "guide/",
      "guide/first%20steps.html": "guide/first%20steps/",
    };
    for (const [name, server] of Object.entries({ dev, preview })) {
      for (const [url, id] of Object.entries(pages)) {
        const { status, text } = await server.get(prefix + url);
        expect.soft([name, url, status]).toEqual([name, url, 200]);
        expect.soft(text).toContain(`page:${id}<`);
      }
      for (const [url, target] of Object.entries(redirects)) {
        const { status, location } = await server.get(prefix + url);
        expect
          .soft([name, url, status, location])
          .toEqual([name, url, 302, prefix + target]);
      }
    }
  });

  it("follows the source names with cleanUrls: false", async () => {
    const { dev, preview, site } = await servers(false, base);
    expect(site.list("dist")).toEqual(Object.keys(FILES).sort());
    for (const server of [dev, preview]) {
      const get = (url: string) => server.get(prefix + url);
      expect((await get("account.html?x")).text).toContain("page:account<");
      expect((await get("guide/")).text).toContain("page:guide/index<");
      expect((await get("account")).location).toBe(`${prefix}account.html`);
      expect((await get("guide")).location).toBe(`${prefix}guide/`);
      expect((await get("account/")).status).toBe(404);
    }
  });
});

it("warns about a link that only dev and preview can redirect", async () => {
  const { dev, preview } = await servers(true, "/");
  for (const server of [dev, preview]) {
    await server.get("/account");
    expect(server.warnings()).toEqual([]);
    await server.get("/account.html");
    expect(server.warnings().join()).toContain("link to /account/ instead");
  }
});

it("serves pages whose name starts with @", async () => {
  const site = createSite({ "@me.html": page("page:me") });
  const config = { plugins: [multiHtml()] };
  const dev = await startDev(site, config);
  await buildSite(site, config);
  for (const server of [dev, await startPreview(site, config)]) {
    expect((await server.get("/@me/")).text).toContain("page:me<");
    expect((await server.get("/@me")).location).toBe("/@me/");
  }
});

it("warns when dev serves an HTML file that is not a page", async () => {
  const site = createSite({ ...FILES, "drafts/idea.html": page("draft") });
  const dev = await startDev(site, {
    plugins: [multiHtml({ ...options(true), exclude: "drafts/**" })],
  });
  await dev.get("/");
  await dev.get("/missing.html");
  expect(dev.warnings()).toEqual([]);
  await dev.get("/drafts/idea.html");
  await dev.get("/drafts/idea");
  expect(dev.warnings()).toHaveLength(1);
  expect(dev.warnings()[0]).toContain("/drafts/idea.html is not a page");
});

it("does not answer unknown URLs with a page unless appType says so", async () => {
  const site = createSite(FILES);
  const mpa = await startDev(site, { plugins: [multiHtml(options(true))] });
  expect((await mpa.get("/missing")).status).toBe(404);
  const spa = await startDev(site, {
    appType: "spa",
    plugins: [multiHtml(options(true))],
  });
  expect((await spa.get("/missing")).text).toContain("page:index<");
});

it("leaves proxied paths, module requests and other methods alone", async () => {
  const site = createSite({
    ...FILES,
    "inline.html": page(
      '<script type="module">import "./dep.js"; window.inline = 1</script>'
    ),
    "dep.js": "export {}",
  });
  const backend = await startDev(createSite({ account: "from the backend" }), {
    plugins: [],
    appType: "custom",
  });
  const target = backend.server.resolvedUrls!.local[0];
  const dev = await startDev(site, {
    plugins: [multiHtml(options(true))],
    server: { proxy: { "/account": target } },
  });
  expect((await dev.get("/account")).text).toContain("from the backend");
  const posted = await fetch(`${dev.server.resolvedUrls!.local[0]}guide`, {
    method: "POST",
    redirect: "manual",
  });
  expect(posted.status).toBe(404);
  const inline = await dev.get("/inline/");
  const [script] = references(inline.text);
  expect(script).toContain("html-proxy");
  const module = await dev.get(script.replaceAll("&amp;", "&"), {
    accept: "*/*",
  });
  expect(module.status).toBe(200);
  expect(module.text).toContain('import "/dep.js"');
});

describe("relative asset references of a page that moves", () => {
  const FILES_WITH_ASSETS = {
    "guide/start.html": page(
      '<img src="../img/a.svg?v=1" srcset="../img/a.svg 1x, b.svg 2x"><a href="start.html">self</a><img src="missing.png"><script src="classic.js"></script><script type="module" src="./start.js"></script>',
      '<link rel="stylesheet" href="start.css">'
    ),
    "guide/start.js": "console.log('start')",
    "guide/start.css": "body { color: red }",
    "guide/classic.js": "",
    "guide/b.svg": `<svg xmlns="http://www.w3.org/2000/svg">${"<g/>".repeat(2000)}</svg>`,
    "img/a.svg": `<svg xmlns="http://www.w3.org/2000/svg">${"<a/>".repeat(2000)}</svg>`,
  };

  it("are resolved from the source file in dev, like in the build", async () => {
    const site = createSite(FILES_WITH_ASSETS);
    const dev = await startDev(site, { base: "/app/", plugins: [multiHtml()] });
    const { text } = await dev.get("/app/guide/start/");
    expect(references(text)).toEqual([
      "/app/guide/start.css",
      "/app/img/a.svg?v=1",
      "/app/img/a.svg 1x, /app/guide/b.svg 2x",
      "start.html",
      "missing.png",
      "classic.js",
      "/app/guide/start.js",
    ]);
    const { warnings } = await buildSite(site, {
      base: "/app/",
      plugins: [multiHtml()],
    });
    for (const messages of [dev.warnings(), warnings]) {
      expect(messages).toHaveLength(2);
      expect(messages[0]).toContain('"missing.png" in guide/start.html');
      expect(messages[1]).toContain('"classic.js" in guide/start.html');
    }
  });

  it("lets a renderBuiltUrl of the user win with a relative base", async () => {
    const site = createSite(FILES_WITH_ASSETS);
    await buildSite(site, {
      base: "./",
      plugins: [multiHtml()],
      experimental: {
        renderBuiltUrl: (file, { type }) =>
          type === "asset" && file.endsWith(".svg")
            ? `https://cdn.test/${file}`
            : undefined,
      },
    });
    const urls = references(site.read("dist/guide/start/index.html"));
    expect(
      urls.some((url) => url.startsWith("https://cdn.test/assets/a-"))
    ).toBe(true);
    expect(urls.some((url) => /^\.\.\/\.\.\/assets\/.*\.js$/.test(url))).toBe(
      true
    );
  });
});
