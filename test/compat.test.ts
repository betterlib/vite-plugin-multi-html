import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { createHtmlPlugin, type HtmlPluginOptions } from "../src/compat";
import { readEnvFiles } from "../src/compat/env";
import {
  buildSite,
  createSite,
  references,
  startDev,
  startPreview,
} from "./helpers";

const TEMPLATE = `<!DOCTYPE html>
<html>
  <head>
    <title><%= title %></title>
  </head>
  <body>
    <div id="app"></div>
    <!-- <script type="module" src="/commented.js"></script> -->
    <script>window.classic = true</script>
    <script type="module" src="/src/old.js"></script>
  </body>
</html>
`;
const SCRIPTS = {
  "src/main.ts": "console.log('main entry')",
  "src/admin.ts": "console.log('admin entry')",
  "src/old.js": "console.log('old entry')",
};
const plain = (options: HtmlPluginOptions = {}) => ({
  plugins: [createHtmlPlugin({ minify: false, ...options })],
});

const entryCode = (site: ReturnType<typeof createSite>, html: string) => {
  const script = references(html).find((url) => url.endsWith(".js"));
  return script ? site.read(`dist${script}`) : undefined;
};

it.each([
  ["index.html", "main.html"],
  ["main.html", "index.html"],
])("lets pages take each other's names (%s listed first)", async (...order) => {
  const site = createSite({
    "index.html": "<p>from index</p>",
    "main.html": "<p>from main</p>",
  });
  const swapped: Record<string, string> = {
    "index.html": "main.html",
    "main.html": "index.html",
  };
  await buildSite(
    site,
    plain({
      pages: order.map((template) => ({
        template,
        filename: swapped[template],
      })),
    })
  );
  expect(site.list("dist")).toEqual(["index.html", "main.html"]);
  expect(site.read("dist/index.html")).toContain("from main");
  expect(site.read("dist/main.html")).toContain("from index");
});

describe("a single page", () => {
  it("replaces module scripts with entry and renders data and tags", async () => {
    const site = createSite({ "index.html": TEMPLATE, ...SCRIPTS });
    const options: HtmlPluginOptions = {
      entry: "src/main.ts",
      verbose: true,
      inject: {
        data: { title: "A & B" },
        tags: [
          {
            tag: "div",
            attrs: { id: "tag" },
            children: [{ tag: "b", children: "nested" }],
            injectTo: "body-prepend",
          },
          { tag: "meta", attrs: { name: "x", content: "y" } },
        ],
      },
    };
    const { warnings } = await buildSite(site, plain(options));
    const html = site.read("dist/index.html");
    expect(html).toContain("<title>A &amp; B</title>");
    expect(html).toMatch(/<div id="tag">\s*<b>nested<\/b>\s*<\/div>/);
    expect(html).toContain('<meta name="x" content="y">');
    expect(html).toContain("window.classic = true");
    expect(html).toContain(
      '<!-- <script type="module" src="/commented.js"></script> -->'
    );
    expect(entryCode(site, html)).toContain("main entry");
    expect(site.list("dist").some((file) => file.includes("old"))).toBe(false);
    expect(warnings.join()).toContain(
      '<script type="module" src="/src/old.js"></script>'
    );

    const dev = await startDev(site, plain(options));
    const page = await dev.get("/");
    expect(page.text).toContain("<title>A &amp; B</title>");
    expect(references(page.text)).toEqual(["/src/main.ts"]);
    expect(page.text).toContain("/@vite/client");
  });

  it("keeps the template's scripts without entry", async () => {
    const site = createSite({ "index.html": TEMPLATE, ...SCRIPTS });
    await buildSite(site, plain({ inject: { data: { title: "T" } } }));
    expect(entryCode(site, site.read("dist/index.html"))).toContain(
      "old entry"
    );
  });

  it("adds src/main.ts to a template without a module script", async () => {
    const site = createSite({
      "index.html": "<html><body></body></html>",
      ...SCRIPTS,
    });
    await buildSite(site, plain());
    expect(entryCode(site, site.read("dist/index.html"))).toContain(
      "main entry"
    );
  });

  it("applies base and cspNonce to the entry", async () => {
    const site = createSite({
      "index.html": "<html><head></head><body></body></html>",
      ...SCRIPTS,
    });
    await buildSite(site, {
      ...plain({ entry: "/src/main.ts" }),
      base: "/app/",
      html: { cspNonce: "NONCE" },
    });
    expect(site.read("dist/index.html")).toMatch(
      /<script type="module" crossorigin src="\/app\/assets\/[^"]+" nonce="NONCE">/
    );
  });

  it("falls back to the page for client-side routes only", async () => {
    const site = createSite({
      "index.html":
        '<html><head><link rel="stylesheet" href="src/a.css"></head><body>app</body></html>',
      "src/a.css": "body { color: red }",
      ...SCRIPTS,
    });
    const config = {
      ...plain({ entry: "src/main.ts" }),
      server: { proxy: { "/api": "http://127.0.0.1:9" } },
    };
    const dev = await startDev(site, config);
    await buildSite(site, config);
    const preview = await startPreview(site, {
      ...config,
      preview: { proxy: {} },
    });
    for (const server of [dev, preview]) {
      const route = await server.get("/users/42?tab=1");
      expect(route.status).toBe(200);
      expect(route.text).toContain("app");
      expect((await server.get("/missing.js", { accept: "*/*" })).status).toBe(
        404
      );
      expect(
        (await server.get("/users/42", { accept: "application/json" })).status
      ).toBe(404);
      expect((await server.get("/missing.png")).status).toBe(404);
    }
    expect(references((await dev.get("/users/42")).text)).toEqual([
      "/src/a.css",
      "/src/main.ts",
    ]);
    expect((await dev.get("/api/users")).status).toBeGreaterThanOrEqual(500);
    const mpa = await startDev(site, { ...config, appType: "mpa" });
    expect((await mpa.get("/users/42")).status).toBe(404);
  });
});

describe("listed pages", () => {
  const FILES = {
    "public/index.html": "<html><body><h1><%= title %></h1></body></html>",
    "templates/admin.html":
      '<html><body><h1><%= title %></h1><img src="./logo.svg"></body></html>',
    "templates/logo.svg": `<svg xmlns="http://www.w3.org/2000/svg">${"<g/>".repeat(2000)}</svg>`,
    "other.html": "<html><body>not listed <%= title %></body></html>",
    ...SCRIPTS,
  };
  const options: HtmlPluginOptions = {
    pages: [
      {
        entry: "src/main.ts",
        filename: "index.html",
        template: "public/index.html",
        injectOptions: { data: { title: "Home" } },
      },
      {
        entry: "/src/admin.ts",
        filename: "area/admin.html",
        template: "templates/admin.html",
        injectOptions: {
          data: { title: "Admin" },
          tags: [{ tag: "i", attrs: { id: "admin" }, injectTo: "body" }],
        },
      },
    ],
  };

  it.each(["/", "./", "/app/"])(
    "have the same URLs and content everywhere with base %s",
    async (base) => {
      const site = createSite(FILES);
      const config = { ...plain(options), base };
      const prefix = base === "./" ? "/" : base;
      const dev = await startDev(site, config);
      await buildSite(site, config);
      const files = site.list("dist");
      expect(files.filter((file) => file.endsWith(".html"))).toEqual([
        "area/admin.html",
        "index.html",
      ]);
      const preview = await startPreview(site, config);
      for (const server of [dev, preview]) {
        expect((await server.get(prefix)).text).toContain("<h1>Home</h1>");
        const admin = await server.get(`${prefix}area/admin.html?x=1`);
        expect(admin.text).toContain("<h1>Admin</h1>");
        expect(admin.text).toContain('<i id="admin"></i>');
        expect((await server.get(`${prefix}other.html`)).text).not.toContain(
          "<h1>"
        );
        const urls = references(admin.text);
        expect(urls.length).toBeGreaterThanOrEqual(2);
        for (const url of urls) {
          const { pathname } = new URL(
            url,
            `http://site${prefix}area/admin.html`
          );
          expect([
            url,
            (await server.get(pathname, { accept: "*/*" })).status,
          ]).toEqual([url, 200]);
        }
      }
    }
  );

  it("supports a root that differs from the working directory and templates outside it", async () => {
    const site = createSite(
      {
        "app/src/main.ts": SCRIPTS["src/main.ts"],
        "views/home.html":
          '<html><body><h1><%= title %></h1><img src="img/logo.svg"><meta property="og:image" content="img/logo.svg"><meta name="description" content="img/logo.svg"></body></html>',
        "views/img/logo.svg": FILES["templates/logo.svg"],
      },
      { onWorkingDrive: true }
    );
    const config = {
      ...plain({
        pages: [
          {
            entry: "src/main.ts",
            filename: "home/index.html",
            template: "../views/home.html",
            injectOptions: { data: { title: "Outside" } },
          },
        ],
      }),
      root: "app",
      server: { fs: { allow: [site.directory] } },
    };
    await buildSite(site, config);
    const html = site.read("app/dist/home/index.html");
    expect(html).toContain("<h1>Outside</h1>");
    expect(references(html)).toEqual([
      expect.stringMatching(/^\/assets\/.+\.js$/),
      expect.stringMatching(/^\/assets\/logo-.+\.svg$/),
    ]);
    expect(html).toMatch(/property="og:image" content="\/assets\/logo-/);
    expect(html).toContain('name="description" content="img/logo.svg"');
    const dev = await startDev(site, config);
    const page = await dev.get("/home/");
    expect(page.text).toContain("<h1>Outside</h1>");
    for (const url of references(page.text)) {
      expect([url, (await dev.get(url, { accept: "*/*" })).status]).toEqual([
        url,
        200,
      ]);
    }
  });

  it("does not confuse a template outside root with a file next to publicDir", async () => {
    const site = createSite({
      "views/home.html": "<p>outside</p>",
      "app/views/home.html": "<p>unrelated</p>",
      "app/public/robots.txt": "",
    });
    const pages = [{ filename: "home.html", template: "../views/home.html" }];
    await buildSite(site, { ...plain({ pages }), root: "app" });
    expect(site.read("app/dist/home.html")).toContain("outside");
  });

  it("uses index.html for an omitted filename and template", async () => {
    const site = createSite({
      "index.html": "<p>from index</p>",
      "other.html": "<p>from other</p>",
    });
    await buildSite(
      site,
      plain({ pages: [{ filename: "a.html" }, { template: "other.html" }] })
    );
    expect(site.list("dist")).toEqual(["a.html", "index.html"]);
    expect(site.read("dist/index.html")).toContain("from other");
  });

  it("adds discovered pages only with discoverPages", async () => {
    const site = createSite(FILES);
    await buildSite(
      site,
      plain({
        ...options,
        discoverPages: true,
        inject: { data: { title: "shared" } },
      })
    );
    expect(site.read("dist/other.html")).toContain("not listed shared");
  });

  it("warns that inject is not used", async () => {
    const site = createSite(FILES);
    const { warnings } = await buildSite(
      site,
      plain({ ...options, inject: { data: { title: "x" } } })
    );
    expect(warnings.join()).toContain('"inject" is not used');
  });

  it.each<[string, HtmlPluginOptions, RegExp]>([
    [
      "a missing template",
      { template: "nope.html" },
      /nope\.html does not exist/,
    ],
    [
      "a shared template",
      {
        pages: [
          { filename: "a.html", template: "other.html" },
          { filename: "b.html", template: "other.html" },
        ],
      },
      /used by both a\.html and b\.html/,
    ],
    [
      "a filename outside the output",
      { pages: [{ filename: "../a.html", template: "other.html" }] },
      /inside build\.outDir/,
    ],
  ])("rejects %s", async (_label, invalid, message) => {
    const site = createSite(FILES);
    await expect(buildSite(site, plain(invalid))).rejects.toThrow(message);
  });

  it("rejects unknown options", () => {
    expect(() =>
      createHtmlPlugin({ inject: { injectData: {} } } as never)
    ).toThrow(/"injectData".*Use "data"/);
    expect(() =>
      createHtmlPlugin({
        pages: [{ filename: "a.html", template: "a.html", inject: {} }],
      } as never)
    ).toThrow(/injectOptions/);
    expect(() => createHtmlPlugin({ cleanUrls: true } as never)).toThrow(
      /Unknown option "cleanUrls"/
    );
  });
});

describe("EJS", () => {
  it("supports conditions, loops, includes and async templates", async () => {
    const site = createSite({
      "index.html": `<ul><% for (const item of items) { %><li><%= item.name %></li><% } %></ul><% if (show) { %>shown<% } else { %>hidden<% } %><%- await include("views/note.ejs", { text: await load() }) %><%- await include("/views/note.ejs", { text: "root" }) %>`,
      "views/note.ejs": "[<%= text %>]",
    });
    await buildSite(
      site,
      plain({
        inject: {
          data: {
            items: [{ name: "a" }, { name: "<b>" }],
            show: false,
            load: async () => "loaded",
          },
          ejsOptions: { async: true },
        },
      })
    );
    expect(site.read("dist/index.html")).toContain(
      "<ul><li>a</li><li>&lt;b&gt;</li></ul>hidden[loaded][root]"
    );
  });

  it("passes ejsOptions on", async () => {
    const site = createSite({
      "index.html": "<p>[?= title ?]</p>",
      "x.ejs": "",
    });
    await buildSite(
      site,
      plain({
        inject: {
          data: { title: "T" },
          ejsOptions: {
            openDelimiter: "[",
            closeDelimiter: "]",
            delimiter: "?",
          },
        },
      })
    );
    expect(site.read("dist/index.html")).toContain("<p>T</p>");
  });

  it("reloads the page when an included template changes", async () => {
    const site = createSite({
      "index.html": '<%- include("views/note.ejs") %>',
      "views/note.ejs": "one",
    });
    const dev = await startDev(site, plain());
    expect((await dev.get("/")).text).toContain("one");
    await dev.watched("views/note.ejs");
    const send = vi.spyOn(dev.server.environments.client.hot, "send");
    site.write("views/note.ejs", "two");
    await vi.waitFor(
      () =>
        expect(send).toHaveBeenCalledWith(
          expect.objectContaining({ type: "full-reload", path: "/index.html" })
        ),
      { timeout: 5000 }
    );
    expect((await dev.get("/")).text).toContain("two");
  });
});

describe(".env files", () => {
  const FILES = {
    "index.html":
      "<p><%= VITE_NAME %>|<%= SECRET_TOKEN %>|<%= typeof PATH %>|<%= EXPANDED %></p>",
    ".env":
      "VITE_NAME=public\nSECRET_TOKEN=do-not-log\nEXPANDED=${VITE_NAME}-x\n",
    ".env.production": "VITE_NAME=production\n",
  };

  it("are passed to templates, and private keys are listed without their values", async () => {
    const site = createSite(FILES);
    const { warnings } = await buildSite(site, plain());
    expect(site.read("dist/index.html")).toContain(
      "<p>production|do-not-log|undefined|production-x</p>"
    );
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toMatch(/prefix: EXPANDED, SECRET_TOKEN\./);
    expect(warnings[0]).not.toContain("do-not-log");
  });

  it("can be turned off", async () => {
    const site = createSite({
      ...FILES,
      "index.html": "<p><%= typeof SECRET_TOKEN %></p>",
    });
    const { warnings } = await buildSite(site, plain({ env: false }));
    expect(site.read("dist/index.html")).toContain("<p>undefined</p>");
    expect(warnings).toEqual([]);
  });

  it("are not read with envDir: false", () => {
    const site = createSite(FILES);
    const config = { root: site.directory, mode: "production" };
    const read = (envDir: string | false) =>
      readEnvFiles({ ...config, envDir });
    expect(read(site.directory)).toHaveProperty("SECRET_TOKEN");
    expect(read(false)).toEqual({});
  });

  it("loses to inject.data", async () => {
    const site = createSite({
      ...FILES,
      "index.html": "<p><%= VITE_NAME %></p>",
    });
    await buildSite(site, plain({ inject: { data: { VITE_NAME: "data" } } }));
    expect(site.read("dist/index.html")).toContain("<p>data</p>");
  });
});

describe("minify", () => {
  const FILES = {
    "views/index.html": `<!DOCTYPE html>
<html>
  <head>
    <style>
      body { color: red; }
    </style>
  </head>
  <body>
    <!-- note -->
    <input type="text" />
    <p>  text  </p>
  </body>
</html>
`,
  };

  it("uses the preset of vite-plugin-html by default", async () => {
    const site = createSite(FILES);
    await buildSite(site, {
      plugins: [createHtmlPlugin({ template: "views/index.html" })],
    });
    expect(site.read("dist/index.html")).toBe(
      "<!doctype html><html><head><style>body{color:red}</style></head><body><input/><p>text</p></body></html>"
    );
  });

  it("passes options on and can be turned off", async () => {
    const site = createSite(FILES);
    const template = "views/index.html";
    await buildSite(site, {
      plugins: [
        createHtmlPlugin({ template, minify: { removeComments: true } }),
      ],
    });
    expect(site.read("dist/index.html")).not.toContain("note");
    expect(site.read("dist/index.html")).toContain("<p>  text  </p>");
    await buildSite(site, {
      plugins: [createHtmlPlugin({ template, minify: false })],
    });
    expect(site.read("dist/index.html")).toContain("<!-- note -->");
  });
});

it("finds .env files above a moved root, up to the working directory", async () => {
  const site = createSite({
    "routes/index.html": "<p><%= VITE_NAME %></p>",
    ".env": "VITE_NAME=parent\n",
  });
  vi.spyOn(process, "cwd").mockReturnValue(path.resolve(site.directory));
  await buildSite(site, { ...plain(), root: "routes" });
  vi.restoreAllMocks();
  expect(site.read("routes/dist/index.html")).toContain("<p>parent</p>");
});
