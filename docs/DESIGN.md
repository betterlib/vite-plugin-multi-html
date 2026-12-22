# Design

This document records how v2 works and why. The README describes how to use it.

## Promise

Put HTML files under Vite's root. They become pages.

The file system is the page list, and the HTML is the source of truth. The core never injects an entry, never removes a script, and never rewrites a link between pages. It stays on Vite's own path (`transformIndexHtml`, Vite's middlewares, Vite's asset resolution) instead of serving HTML by itself.

Out of scope: being a complete replacement for `vite-plugin-html`, generating many pages from one template, a home-made template language, rewriting links between pages, host-specific redirects, and old versions of Vite or Node.js.

## Supported versions

Node.js 22.12 or later, and Vite 6, 7 and 8. The tests run against the lowest and the latest of them. The behaviour described here was checked against the sources of Vite 6.4, 7.3 and 8.4.

Vite 8's experimental full-bundle dev mode (`experimental.bundledDev`) is not supported, because it does not serve HTML through the dev middlewares used here.

## Structure

One engine does everything that concerns Vite. The core and the compatibility layer are two configurations of it.

| Module | Responsibility |
| --- | --- |
| `src/index.ts` | Public core API: `multiHtml` (default), `createMultiHtmlPlugin` |
| `src/compat.ts` | Public compatibility API: `createHtmlPlugin` |
| `src/engine.ts` | The Vite plugin: input, dev and preview URLs, rendering hook, reloads, output names |
| `src/page.ts` | The `Page` model and collision checks |
| `src/discovery.ts` | Finding HTML files and applying the conventions |
| `src/url.ts` | URL rules shared by dev and preview |
| `src/html-scanner.ts` | A small scanner that knows comments, raw text elements, tags, attributes and `<% %>` |
| `src/template.ts` | Includes and variables |
| `src/asset-references.ts` | Re-basing relative asset references |
| `src/compat/*` | EJS, entry replacement, `.env`, minification, option checks |

The engine takes two functions. `findPages` returns source files with their output paths, and `render` turns the source HTML into the final HTML. The core passes discovery and the template module. The compatibility layer passes the listed pages and EJS.

The package has no runtime dependencies. `vite` is a peer dependency, and `ejs` and `html-minifier-terser` are optional peers loaded with a dynamic `import()` only when they are needed.

## Page discovery

- Every `.html` file under `root` is a candidate. Symbolic links to directories are not followed, so a cycle cannot occur.
- `node_modules`, `.git`, `build.outDir` and `publicDir` are never searched.
- A file is not a page if one of its path segments is `partials`, or if a file or directory name starts with `_`. These files are listed in one warning at dev start and at build.
- `include` and `exclude` are Vite's `FilterPattern`, resolved against `root` with Vite's `createFilter`. When `include` is set, only the files it matches are pages, and the conventions above do not apply to them. Files dropped by the user's own `include` or `exclude` are not warned about, because the user asked for it.
- `excludePartials: false` turns the conventions off.
- Pages are sorted by path, so the order does not depend on the file system.

In dev the directory is searched again for every page navigation. That makes added and removed files visible without a restart and without a cache that can go stale. Asset requests do not trigger a search.

### Merging with the existing input

Pages are added in the `configEnvironment` hook of the `client` environment only. Adding them to the top-level `build.rollupOptions.input` would leak HTML into SSR builds, because Vite merges top-level build options into every environment.

- A string or object input is merged by name. The same name with a different file is an error.
- An array input stays an array, and pages that are not in it yet are appended.
- A page that the user already lists keeps the user's name.
- Vite 8 has `rolldownOptions` and a top-level `input`. Both are read, and the result is written where Vite 8 gives it priority.
- Library builds (`build.lib`) and SSR builds get no pages.

`vite build --watch` fixes its input when it starts, so a page added while it is running needs a restart.

## Output and URLs

`cleanUrls` is on by default. Every page has one canonical URL.

| Source | Output, `cleanUrls: true` | URL | Output, `cleanUrls: false` | URL |
| --- | --- | --- | --- | --- |
| `index.html` | `index.html` | `/` | `index.html` | `/` |
| `account.html` | `account/index.html` | `/account/` | `account.html` | `/account.html` |
| `guide/index.html` | `guide/index.html` | `/guide/` | `guide/index.html` | `/guide/` |
| `404.html` | `404.html` | `/404.html` | `404.html` | `/404.html` |

`404.html` keeps its name in any directory, because static hosts look for exactly that file.

### Request rules

Dev and preview use the same function. Dev asks the page list whether an output exists, and preview asks the output directory.

| Request | `cleanUrls: true` | `cleanUrls: false` |
| --- | --- | --- |
| `/account/` | page | not found |
| `/account` | redirect to `/account/` | redirect to `/account.html` |
| `/account.html` | redirect to `/account/` | page |
| `/guide/`, `/guide/index.html` | page | page |
| `/guide` | redirect to `/guide/` | redirect to `/guide/` |

- Redirects are `302` with `Cache-Control: no-store`, and keep the query.
- The alternative was to serve the page directly at every alias. It was rejected because `/account` and `/account/` resolve relative links differently, and because Vite's client only reloads a page whose URL matches the file it is told about.
- `/account.html` does not exist in the build output, so a static host answers 404 there. Dev and preview log a warning when they redirect it, so that such a link is noticed before deployment.
- Vite's dev server answers with any HTML file under `root`, also when it is not a page. The build does not contain such a file, so dev logs a warning.
- Requests that match `server.proxy` or `preview.proxy`, module requests (`?import`, `?html-proxy`) and non-GET requests are left alone.

In dev the middleware only rewrites `req.url` to the source file. Vite then reads the file, runs `transformIndexHtml` and sends the response, so the HMR client and other plugins are kept.

`appType` becomes `mpa` unless the user sets it.

### Collisions

These are errors in dev and build: two pages with the same output, a page whose output or source path exists in `publicDir`, and a renamed page whose output name is already used in the bundle. The source path counts because Vite's public middleware would answer the rewritten dev request. The check runs for every navigation in dev, so it reads the names in `publicDir` once and only looks for files under a name that a page shares.

### Relative asset references

With `cleanUrls`, `account.html` is served one level deeper than it is stored. Vite's build resolves `src="src/a.js"` from the source file, so it works. In dev the browser would request `/account/src/a.js` and get a 404. This was reproduced on Vite 6.4, 7.3 and 8.4.

In dev only, relative asset references are therefore rewritten to the root-based path of the same source file. Vite does the same for its own `index.html` fallback.

- Only the attributes that Vite's build resolves are touched, including the image, audio and video URLs in `<meta>`. `<a href>`, forms and iframes are not. Attributes added with `html.additionalAssetSources` are not known to the plugin.
- A reference is rewritten only if the file exists relative to the source, which is also Vite's build condition.
- A relative asset reference that does not exist relative to the source stays as it is, and is reported once in dev and build when the page's depth changes, because the browser will resolve it from the new URL.

### Relative base

With `base: "./"` Vite computes asset URLs from the source path, so a renamed page would point to the wrong directory. When `base` is relative, the plugin sets `experimental.renderBuiltUrl` for HTML hosts and computes the URL from the output path. A `renderBuiltUrl` given by the user runs first, and its result wins. Other host types keep Vite's default.

`page.url` starts with `/` when the base is relative, because the deployment path is not known at build time.

### Output renaming

Pages are renamed in a `generateBundle` hook with `order: "post"`, after Vite has emitted them.

- Plugins that read HTML in `generateBundle` before that see the source name. Plugins that read files in `writeBundle` or `closeBundle` see the final name.
- `manifest.json` is not affected. It is keyed by source path, and HTML assets are not part of it.

## Templates

| Syntax | Meaning |
| --- | --- |
| `<%= key %>` | Escaped variable |
| `<%- key %>` | Raw variable |
| `<%- include("partials/header.html") %>` | Include |
| `<%%` | A literal `<%`, as in EJS |

Anything else between `<%` and `%>` is an error that points to the compatibility layer: expressions, `user.name`, `<% if %>`, comments, and a second argument to `include`. An unclosed `<%` is an error too.

### Where the syntax applies

| Place | Variables | Includes |
| --- | --- | --- |
| Text | yes | yes |
| Attribute values | yes | error |
| `<title>`, `<textarea>` | yes | left as is |
| Comments, `<script>`, `<style>` content | left as is | left as is |

Browsers decode character references in `<title>` and `<textarea>`, so escaped output is correct there. In `<script>` and `<style>` it is not, and code samples are common. If a defined variable is used in a `<script>` or `<style>`, a warning says that it was not replaced. The same warning is given for an include in one of the elements where it is left as is.

### Order

1. Includes are expanded recursively.
2. Variables are replaced once in the expanded page, with the variables of that page.
3. Values are never scanned again, so a value cannot cause a file to be read.

This runs in `transformIndexHtml` with `order: "pre"`. Vite then handles scripts, styles and images from partials like those of the page. Vite's own `%VITE_NAME%` replacement runs afterwards.

### Includes

- One string literal, single or double quoted.
- A relative path starts from the including file. A path starting with `/` starts from `root`.
- `.html` is added when there is no extension. Other extensions are errors.
- URLs, queries, hashes, backslashes and paths outside `root` are errors.
- A missing file is reported with the including file and line, and a cycle with its whole path.
- Relative references inside a partial are not adjusted to the partial. They are resolved from the page, so the README recommends paths starting with `/`.

### Variables

- `variables` is an object, or a synchronous function that receives `{ page }`. The function's result is the complete set for that page. Nothing is merged implicitly.
- `page` has `path`, `name` (the path without `.html`), `url`, `outputPath` and `isIndex`.
- Values are strings, numbers, booleans, `null` or `undefined`. Anything else is an error that names the key.
- `include` is reserved.
- `undefinedVariables` is `"error"` (default), `"warn"` or `"empty"`. The last two output an empty string. `null` and `undefined` count as undefined.

Errors name the file and line where the placeholder is written, also when it is in a partial.

## Reloading

Each page remembers the partials it used, including one that failed to load. When a page or one of its partials changes, a full reload is sent for the output path of every affected page. Vite's own message uses the source path, which its client does not match with `/account/`.

In `vite build --watch`, partials are registered in a `transform` hook that runs after Vite has rendered the page. With Rollup (Vite 6 and 7) it is not enough to watch the files, because an unchanged page would come from the module cache.

A `variables` function is treated as a pure function of `page`. Files that it reads are not watched.

## Compatibility layer

`vite-plugin-multi-html/compat` exports `createHtmlPlugin` with the options of `vite-plugin-html` 3. It lists its pages, renders with EJS, and does not find pages by itself unless `discoverPages: true` is set. Its output names are exactly the given `filename`, so `cleanUrls` is off.

| Topic | Decision |
| --- | --- |
| Single page | `template` defaults to `index.html`, and the output is `index.html` |
| `entry` | A path from `root`. `src/main.ts`, `./src/main.ts` and `/src/main.ts` are the same |
| `entry` omitted | The original README names `src/main.ts` as the default, but its code injects nothing. The template's own module scripts are kept. `/src/main.ts` is added only when a single page has no module script and that file exists |
| `pages[].filename` or `template` omitted | `index.html`, as in the original |
| `pages[].entry` omitted | The top-level `entry` is used, as in the original |
| One template for several pages | Error. It did not work in the original build either |
| `pages` with `inject` | `inject` is ignored by the listed pages, as in the original, and a warning says so |
| Unknown options | Error, with a hint for the names of version 2 |

### Entry replacement

All `<script type="module">` elements outside comments are removed, inline ones included. Then `<script type="module" src="…">` is inserted before the last `</body>`, or before `</html>`, or at the end. Classic scripts, import maps and `modulepreload` links stay. The insertion happens before Vite processes the page, so `base`, `modulepreload` and `html.cspNonce` apply to it as to any other script. `verbose` logs what was removed.

### EJS data

From low to high priority: `config.env`, `config.define`, `.env` files, `inject.data`.

`.env` files are read for all keys, not only those with a public prefix. Keys that do not match `envPrefix` are listed in one warning by name, never by value. `env: false` turns this off, and so does Vite's `envDir: false`. Files are searched from `envDir` upwards to the working directory, and the first directory with a matching file is used. Only keys that are written in these files are passed on, so the rest of `process.env` does not leak into templates.

`filename` and `root` are set for EJS, so relative and `/` includes work. `inject.ejsOptions` can override everything. EJS is loaded only if the template contains an opening delimiter.

### Minification

`minify` defaults to `true` with the original preset, and an object is passed to `html-minifier-terser` unchanged. If the package is missing, an explicit `minify` is an error, and the default is skipped with a warning. All HTML files in the bundle are minified, as in the original.

### Templates outside `root`

Vite cannot emit HTML for a source outside `root`. Such a template is built under a virtual ID at its output path, with its relative asset references re-based to it. In dev it is served through `/@fs/`, so `server.fs.allow` must cover it. On Windows, Vite serves static assets through `/@fs/` only from the drive of the working directory, so such a template and its images should be on the same drive. Relative imports inside an inline module script of such a template are not re-based and should start with `/`.

A template in `publicDir` works, but Vite also copies the unrendered file to the output. This is the same with the original, and the README recommends another directory.

### History fallback

Only for a single page without `discoverPages`, and only if `appType` is not set to `mpa` or `custom`. A GET request that accepts `text/html`, has no dot in its last segment and matches no page, proxy or Vite path gets the page. Asset requests are therefore never answered with HTML.

## Package

ESM and CJS builds with separate type definitions for `.` and `./compat`. There is no top-level `await` and no `import.meta`. `scripts/smoke.mjs` packs the package, installs it next to the lowest and the latest Vite, and loads both formats and their types. Vite 6 types its CommonJS entry as `any`, so the plugin's `.d.cts` files cannot be checked against Vite's `Plugin` type there.

`package.json` keeps the last published version. The release workflow sets the new one.

## Tests

| Files | What they check |
| --- | --- |
| `src/*.test.ts` | The scanner and the template engine, without Vite |
| `test/*.test.ts` | Builds, dev servers and preview servers on Vite 6.0 and the latest Vite |
| `test/routes-app.test.ts` | A five-page app with `root: "routes"`, `base: "./"` and shared variables |
| `test/readme.test.ts` | The examples in the README. Code fences that name a file are built, and shown outputs and errors are compared |
| `scripts/smoke.mjs` | The packed package |

The tooling needs a newer Node.js than the package, so CI builds on Node.js 24 before it runs the tests on 22.12.
