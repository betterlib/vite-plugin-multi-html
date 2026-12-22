import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import multiHtml from "vite-plugin-multi-html";
import type { InlineConfig, PluginOption } from "vite";
import { buildSite, createSite, startDev, startPreview } from "./helpers";

const readme = readFileSync(
  path.join(import.meta.dirname, "../README.md"),
  "utf8"
);

/** Code blocks whose fence names a file, as in ```html index.html, under each heading. */
const examples = readme
  .split(/^(?=#{2,3} )/m)
  .map((section) => ({
    heading: /^#+ (.*)/.exec(section)?.[1] ?? "",
    files: Object.fromEntries(
      [...section.matchAll(/^```\w+ (\S+)\n(.*?)^```$/gms)].map(
        ([, name, code]) => [name, code]
      )
    ),
  }))
  .filter(({ files }) => Object.keys(files).length > 0);

const filesOf = (heading: string) => {
  const example = examples.find((candidate) => candidate.heading === heading);
  if (!example) throw new Error(`The README has no example in "${heading}"`);
  return example.files;
};

/** The example of a heading as a project, with the files that the README only mentions. */
const loadExample = async (
  heading: string,
  mentioned: Record<string, string> = {}
) => {
  const files = filesOf(heading);
  const isShown = (name: string) =>
    name === "error" || name.startsWith("dist/");
  // The configs import this package and Vite, which only resolve inside the repository.
  const site = createSite(
    {
      ...Object.fromEntries(
        Object.entries(files).filter(([name]) => !isShown(name))
      ),
      ...mentioned,
    },
    { onWorkingDrive: true }
  );
  const config = files["vite.config.ts"]
    ? (
        (await import(path.join(site.directory, "vite.config.ts"))) as {
          default: InlineConfig & { plugins: PluginOption[] };
        }
      ).default
    : { plugins: [multiHtml()] };
  return { site, files, config };
};

const HEADINGS_WITH_OWN_TEST = [
  "Install",
  "Pages",
  "Example with several pages",
];

describe("README examples", () => {
  it.each(
    examples
      .map(({ heading }) => heading)
      .filter((heading) => !HEADINGS_WITH_OWN_TEST.includes(heading))
  )("%s: gives the shown output or error", async (heading) => {
    const { site, files, config } = await loadExample(heading);
    if (files.error) {
      await expect(buildSite(site, config)).rejects.toThrow(files.error.trim());
      return;
    }
    await buildSite(site, config);
    const shown = Object.keys(files).filter((name) => name.startsWith("dist/"));
    expect(shown).not.toEqual([]);
    for (const name of shown) {
      expect(site.read(name).trim().replace(/\n+/g, "\n")).toBe(
        files[name].trim()
      );
    }
  });

  it("Install: serves both pages everywhere", async () => {
    const { site, config } = await loadExample("Install", {
      "src/main.ts": "console.log('main')",
    });
    await buildSite(site, config);
    for (const server of [
      await startDev(site, config),
      await startPreview(site, config),
    ]) {
      expect((await server.get("/")).text).toContain("<title>Home</title>");
      expect((await server.get("/about/")).text).toContain(
        "<title>About</title>"
      );
    }
  });

  it("Pages: matches the table and the config for a separate root", async () => {
    const rows = [
      ...readme.matchAll(
        /^\| `(\S+\.html)` \| `(\S+\.html)` \| `(\/\S*)` \|$/gm
      ),
    ].map(([, file, output, url]) => ({ file, output, url }));
    expect(rows.length).toBeGreaterThan(3);
    const { site, config } = await loadExample("Pages", {
      "routes/drafts/idea.html": "draft",
      "coverage/index.html": "coverage",
      ...Object.fromEntries(
        rows.map(({ file }) => [`routes/${file}`, `<p>${file}</p>`])
      ),
    });
    await buildSite(site, config);
    expect(site.list("dist")).toEqual(rows.map(({ output }) => output).sort());
    const preview = await startPreview(site, config);
    for (const { file, url } of rows) {
      const { status, text } = await preview.get(url);
      expect([url, status]).toEqual([url, 200]);
      expect(text).toContain(`<p>${file}</p>`);
    }
  });

  it("Example with several pages: builds both pages", async () => {
    const { site, config } = await loadExample("Example with several pages", {
      "src/main.ts": "console.log('main')",
      "src/admin.ts": "console.log('admin')",
    });
    await buildSite(site, config);
    const home = site.read("dist/index.html");
    expect(home).toContain("<title>Home</title>");
    expect(home).toContain("<p>a</p><p>b</p>");
    expect(home).toContain('<script type="module"');
    const admin = site.read("dist/admin/index.html");
    expect(admin).toContain("<title>Admin</title>");
    expect(admin).toContain('<body><div id="modal"></div>');
  });
});
