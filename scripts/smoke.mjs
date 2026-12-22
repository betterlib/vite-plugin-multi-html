// Checks the packed tarball the way a user gets it: contents, ESM, CJS, types and missing optional peers.
import assert from "node:assert/strict";
import { execFile, execFileSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";

const run = promisify(execFile);
const repository = path.resolve(import.meta.dirname, "..");
const workspace = realpathSync(
  mkdtempSync(path.join(tmpdir(), "multi-html-smoke-"))
);
const typescript = path.join(
  path.dirname(createRequire(import.meta.url).resolve("typescript")),
  "tsc.js"
);

const EXPECTED_FILES = [
  "LICENSE",
  "README.md",
  "dist/compat.cjs",
  "dist/compat.d.cts",
  "dist/compat.d.mts",
  "dist/compat.mjs",
  "dist/index.cjs",
  "dist/index.d.cts",
  "dist/index.d.mts",
  "dist/index.mjs",
  "package.json",
];

const LOADERS = {
  "esm.mjs": `
import * as vite from "vite";
import multiHtml, { createMultiHtmlPlugin } from "vite-plugin-multi-html";
import { createHtmlPlugin } from "vite-plugin-multi-html/compat";
import check from "./check.cjs";
await check({ vite, multiHtml, createMultiHtmlPlugin, createHtmlPlugin });
`,
  "cjs.cjs": `
const { default: multiHtml, createMultiHtmlPlugin } = require("vite-plugin-multi-html");
const { createHtmlPlugin } = require("vite-plugin-multi-html/compat");
const check = require("./check.cjs");
import("vite").then((vite) => check({ vite, multiHtml, createMultiHtmlPlugin, createHtmlPlugin }));
`,
  "check.cjs": `
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
module.exports = async ({ vite, multiHtml, createMultiHtmlPlugin, createHtmlPlugin }) => {
  assert.equal(multiHtml, createMultiHtmlPlugin);
  const outDir = "dist-" + process.argv[2];
  const warnings = [];
  const customLogger = { ...vite.createLogger("silent"), warn: (text) => warnings.push(text), warnOnce: (text) => warnings.push(text) };
  const build = (plugins, root) => vite.build({ root, configFile: false, customLogger, plugins, build: { outDir, emptyOutDir: true } });
  await build([multiHtml({ variables: { name: "packed" } })], "core");
  assert.match(readFileSync("core/" + outDir + "/about/index.html", "utf8"), /<p>packed<\\/p>/);
  await build([createHtmlPlugin()], "plain");
  assert.match(warnings.join(), /html-minifier-terser" is not installed/);
  await assert.rejects(build([createHtmlPlugin({ minify: true })], "plain"), /minify needs the package "html-minifier-terser"/);
  await assert.rejects(build([createHtmlPlugin()], "core"), /the package "ejs" is not installed/);
};
`,
};

const TYPES = `
import type { Plugin } from "vite";
import multiHtml, { createMultiHtmlPlugin, type MultiHtmlOptions, type Page } from "vite-plugin-multi-html";
import { createHtmlPlugin, type HtmlPluginOptions } from "vite-plugin-multi-html/compat";
const options: MultiHtmlOptions = { variables: ({ page }: { page: Page }) => ({ id: page.name, count: 1 }) };
const core: Plugin = multiHtml(options);
const named: Plugin = createMultiHtmlPlugin();
const compatOptions: HtmlPluginOptions = { inject: { data: { user: { name: "x" } }, tags: [{ tag: "p" }] } };
const compat: Plugin[] = createHtmlPlugin(compatOptions);
// @ts-expect-error nested values are not supported by the core
multiHtml({ variables: { user: { name: "x" } } });
export { core, named, compat };
`;

// Vite 6 types its CommonJS entry as any, so the Plugin type cannot be imported there.
const TYPES_WITHOUT_VITE = TYPES.replace(/^import type .* from "vite";$/m, "")
  .replaceAll(": Plugin[]", "")
  .replaceAll(": Plugin", "");

const createConsumer = (name, viteDirectory, commonJsTypes) => {
  const directory = path.join(workspace, name);
  const modules = path.join(directory, "node_modules");
  mkdirSync(modules, { recursive: true });
  execFileSync("tar", ["-xzf", `../../${tarball}`], { cwd: modules });
  renameSync(
    path.join(modules, "package"),
    path.join(modules, "vite-plugin-multi-html")
  );
  symlinkSync(
    path.join(repository, "node_modules", viteDirectory),
    path.join(modules, "vite"),
    "junction"
  );
  const files = {
    ...LOADERS,
    "package.json": "{}",
    "core/index.html": "<p><%= name %></p>",
    "core/about.html": "<p><%= name %></p>",
    "plain/index.html": "<p>plain</p>",
    "types.mts": TYPES,
    "types.cts": commonJsTypes,
  };
  for (const [file, content] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(directory, file)), { recursive: true });
    writeFileSync(path.join(directory, file), content);
  }
  return directory;
};

const checkTypes = (directory) =>
  run(
    process.execPath,
    [
      typescript,
      "--noEmit",
      "--strict",
      "--skipLibCheck",
      "--target",
      "es2024",
      "--module",
      "nodenext",
      "types.mts",
      "types.cts",
    ],
    { cwd: directory }
  );

let tarball;
try {
  const npm = process.env.npm_execpath;
  assert(npm, "Run this through npm: npm run test:package");
  const packed = JSON.parse(
    execFileSync(
      process.execPath,
      [
        npm,
        "pack",
        "--json",
        "--ignore-scripts",
        "--pack-destination",
        workspace,
      ],
      { cwd: repository, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }
    )
  );
  const [details] = Array.isArray(packed) ? packed : Object.values(packed);
  tarball = details.filename;
  assert(existsSync(path.join(workspace, tarball)));
  const files = details.files.map((file) => file.path).sort();
  // Shared chunks have a content hash in their name.
  const named = files.filter(
    (file) => !/^dist\/.+-[\w-]{8}\.(?:d\.)?[cm][jt]s$/.test(file)
  );
  assert.deepEqual(named, EXPECTED_FILES);

  const consumers = [
    createConsumer("latest", "vite", TYPES),
    createConsumer("lowest", "vite-lowest", TYPES_WITHOUT_VITE),
  ];
  const [latest] = consumers;
  assert.doesNotMatch(
    readFileSync(
      path.join(latest, "node_modules/vite-plugin-multi-html/dist/index.cjs"),
      "utf8"
    ),
    /import\.meta/
  );
  await Promise.all(
    consumers.flatMap((directory) => [
      run(process.execPath, ["esm.mjs", "esm"], { cwd: directory }),
      run(process.execPath, ["cjs.cjs", "cjs"], { cwd: directory }),
      checkTypes(directory),
    ])
  );
  console.log(
    `${tarball}: ${files.length} files, ESM, CJS and types are fine.`
  );
  console.log(files.join("\n"));
} catch (error) {
  console.error(error.stdout || "", error);
  process.exitCode = 1;
} finally {
  rmSync(workspace, { recursive: true, force: true, maxRetries: 5 });
}
