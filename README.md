# vite-plugin-multi-html

> Put HTML files under Vite's root. They become pages.

[![npm](https://img.shields.io/npm/v/vite-plugin-multi-html)](https://www.npmjs.com/package/vite-plugin-multi-html)
[![npm downloads](https://img.shields.io/npm/dm/vite-plugin-multi-html)](https://www.npmjs.com/package/vite-plugin-multi-html)
[![CI](https://img.shields.io/github/actions/workflow/status/betterlib/vite-plugin-multi-html/ci.yml?branch=main&label=CI)](https://github.com/betterlib/vite-plugin-multi-html/actions)
[![License](https://img.shields.io/github/license/betterlib/vite-plugin-multi-html)](https://github.com/betterlib/vite-plugin-multi-html/blob/main/LICENSE)
[![Node](https://img.shields.io/node/v/vite-plugin-multi-html)](https://www.npmjs.com/package/vite-plugin-multi-html)
[![Module](https://img.shields.io/badge/module-ESM%20%2B%20CJS-blue)](https://www.npmjs.com/package/vite-plugin-multi-html)
[![Vite](https://img.shields.io/badge/vite-6%20%7C%207%20%7C%208-646cff)](https://vite.dev)

There is no page list to maintain. The plugin finds the HTML files, fills in variables, includes partials and gives every page a clean URL. Your HTML stays the source of truth: scripts and links are never added or removed for you.

## Install

```sh
npm install -D vite-plugin-multi-html
```

```ts vite.config.ts
import { defineConfig } from "vite";
import multiHtml from "vite-plugin-multi-html";

export default defineConfig({
  plugins: [multiHtml()],
});
```

That is the whole setup. Add a page by adding a file:

```html index.html
<!doctype html>
<html lang="en">
  <head>
    <title>Home</title>
  </head>
  <body>
    <a href="/about/">About</a>
    <script type="module" src="/src/main.ts"></script>
  </body>
</html>
```

```html about.html
<!doctype html>
<html lang="en">
  <head>
    <title>About</title>
  </head>
  <body>
    <a href="/">Home</a>
  </body>
</html>
```

`about.html` is now at `/about/` in dev, in preview and in the build. Pages added while the dev server runs work without a restart.

## Pages

Every `.html` file under Vite's [`root`](https://vite.dev/config/shared-options.html#root) is a page, at any depth.

| File | Output | URL |
| --- | --- | --- |
| `index.html` | `index.html` | `/` |
| `account.html` | `account/index.html` | `/account/` |
| `guide/index.html` | `guide/index.html` | `/guide/` |
| `guide/setup.html` | `guide/setup/index.html` | `/guide/setup/` |
| `404.html` | `404.html` | `/404.html` |

Two files with the same output, such as `account.html` and `account/index.html`, are an error.

Link to the URL in the table. Dev and preview redirect `/account` and `/account.html` to `/account/`, but the build has no file at `/account.html`, so a static host answers 404 there. The redirect logs a warning to help you find such links.

These files are not pages:

- Anything in `node_modules`, `.git`, `build.outDir` or `publicDir`.
- Files in a directory named `partials`, and files or directories whose name starts with `_`. They are listed in one warning, so that a page never disappears without a word. Match them with `exclude` to silence it.

Vite's dev server still answers with such a file when you open its path. The build does not contain it, so the plugin logs a warning.

If the root is also your repository root, other tools may leave HTML there, for example coverage reports. Exclude them, or move your pages into their own directory:

```ts vite.config.ts
import { defineConfig } from "vite";
import multiHtml from "vite-plugin-multi-html";

export default defineConfig({
  root: "routes",
  build: { outDir: "../dist", emptyOutDir: true },
  plugins: [multiHtml({ exclude: "drafts/**" })],
});
```

> [!NOTE]
> `vite build --watch` fixes its pages when it starts. Restart it after adding a page.

## Variables

```ts vite.config.ts
import { defineConfig } from "vite";
import multiHtml from "vite-plugin-multi-html";

export default defineConfig({
  plugins: [
    multiHtml({
      variables: { siteName: "Cats & Dogs", badge: "<b>new</b>" },
    }),
  ],
});
```

```html index.html
<title><%= siteName %></title>
<p title="<%= siteName %>"><%= badge %></p>
<p><%- badge %></p>
```

```html dist/index.html
<title>Cats &amp; Dogs</title>
<p title="Cats &amp; Dogs">&lt;b&gt;new&lt;/b&gt;</p>
<p><b>new</b></p>
```

Use `<%= key %>`, which escapes the value. `<%- key %>` outputs it as it is, so keep it for HTML that you trust.

- Values are strings, numbers, booleans, `null` or `undefined`. `0` becomes `0` and `false` becomes `false`.
- Text, attribute values, `<title>` and `<textarea>` are filled in. Comments and the contents of `<script>` and `<style>` are left alone.
- Write `<%%` for a literal `<%`.
- Expressions such as `<%= user.name %>` or `<% if (x) { %>` are errors. The [compatibility layer](#coming-from-vite-plugin-html) has full EJS.

### Variables for each page

Pass a function to give pages different values. It must be synchronous, and its result is the complete set for that page, so spread in the shared values yourself.

```ts vite.config.ts
import { defineConfig } from "vite";
import multiHtml from "vite-plugin-multi-html";

const shared = { siteName: "My site" };
const titles: Record<string, string> = {
  "index.html": "Home",
  "guide/setup.html": "Setup",
};

export default defineConfig({
  plugins: [
    multiHtml({
      variables: ({ page }) => ({
        ...shared,
        title: titles[page.path] ?? page.name,
        canonical: `https://example.com${page.url}`,
      }),
    }),
  ],
});
```

```html guide/setup.html
<title><%= title %> | <%= siteName %></title>
<link rel="canonical" href="<%= canonical %>" />
```

```html dist/guide/setup/index.html
<title>Setup | My site</title>
<link rel="canonical" href="https://example.com/guide/setup/" />
```

| `page` | For `guide/setup.html` |
| --- | --- |
| `path` | `guide/setup.html` |
| `name` | `guide/setup` |
| `url` | `/guide/setup/`, with `base` in front |
| `outputPath` | `guide/setup/index.html` |
| `isIndex` | `false` |

With a relative `base` such as `"./"` the deployment path is unknown, so `page.url` starts with `/`.

### Undefined variables

A variable that is not defined is an error that names the place:

```html index.html
<h1>Welcome</h1>
<p><%= sitename %></p>
```

```text error
Undefined variable "sitename" at index.html:2 (page index.html).
```

Set `undefinedVariables` to `"warn"` or `"empty"` to output an empty string instead.

## Partials

```html index.html
<%- include("partials/header.html") %>
<main>Hello</main>
```

```html partials/header.html
<header><%= siteName %></header>
```

```ts vite.config.ts
import { defineConfig } from "vite";
import multiHtml from "vite-plugin-multi-html";

export default defineConfig({
  plugins: [multiHtml({ variables: { siteName: "My site" } })],
});
```

```html dist/index.html
<header>My site</header>
<main>Hello</main>
```

- A path is relative to the file that includes it. A path starting with `/` starts at Vite's root. `.html` can be left out.
- Partials can include partials, and use the variables of the page.
- Keep them in `partials/` or start their name with `_`, so that they do not become pages.
- Editing a partial reloads the pages that use it.
- Scripts, styles and images in a partial are processed by Vite as if they were written in the page. Start their paths with `/`, because relative ones are resolved from the page and not from the partial.
- `include` takes one string and nothing else. For locals, use EJS through the [compatibility layer](#coming-from-vite-plugin-html).

A missing file, a file outside the root and a circular include are errors:

### Circular includes

```html index.html
<%- include("_a") %>
```

```html _a.html
<%- include("_b") %>
```

```html _b.html
<%- include("_a") %>
```

```text error
Circular include at _b.html:1: _a.html -> _b.html -> _a.html
```

## Options

| Option | Type | Default | Description |
| --- | --- | --- | --- |
| `variables` | object or `({ page }) => object` | `{}` | Values for `<%= key %>` and `<%- key %>` |
| `include` | [`FilterPattern`](https://vite.dev/guide/api-plugin.html#filtering-include-exclude-pattern) | all HTML files | Only these files become pages, including those in `partials` or with a `_` name |
| `exclude` | `FilterPattern` | none | These files do not become pages |
| `excludePartials` | `boolean` | `true` | Leave out `partials` directories and `_` names |
| `cleanUrls` | `boolean` | `true` | `account.html` becomes `account/index.html`. With `false`, files keep their names |
| `undefinedVariables` | `"error"`, `"warn"` or `"empty"` | `"error"` | What to do with an undefined variable |
| `verbose` | `boolean` | `false` | Log the pages that were found |

Patterns are relative to Vite's root. An unknown option is an error.

`appType` is set to `"mpa"` unless you set it. Pages are added to an existing `build.rollupOptions.input`, and a name that is used for two files is an error.

## Same result in dev, preview and build

All three use the same URL rules and render pages with the same code. HTML goes through Vite's own pipeline, so HMR, `base` and other plugins that use `transformIndexHtml` work as usual, also with a relative base.

`account.html` is served from `/account/`, one level deeper than the file. Relative paths to scripts, styles and images keep working, because Vite's build resolves them from the file and the plugin does the same in dev. Links in `<a href>` are never changed. A relative link is resolved by the browser from the page's URL, so prefer links that start with `/`.

## Coming from vite-plugin-html

`vite-plugin-multi-html/compat` takes the options of `vite-plugin-html` 3. EJS and the minifier are optional peer dependencies that only this layer uses:

```sh
npm install -D vite-plugin-multi-html ejs html-minifier-terser
npm uninstall vite-plugin-html
```

Then change the import:

```diff
-import { createHtmlPlugin } from "vite-plugin-html";
+import { createHtmlPlugin } from "vite-plugin-multi-html/compat";
```

### Example with several pages

```ts vite.config.ts
import { defineConfig } from "vite";
import { createHtmlPlugin } from "vite-plugin-multi-html/compat";

export default defineConfig({
  plugins: [
    createHtmlPlugin({
      minify: true,
      pages: [
        {
          filename: "index.html",
          template: "templates/index.html",
          entry: "src/main.ts",
          injectOptions: { data: { title: "Home", items: ["a", "b"] } },
        },
        {
          filename: "admin/index.html",
          template: "templates/admin.html",
          entry: "src/admin.ts",
          injectOptions: {
            data: { title: "Admin" },
            tags: [
              { tag: "div", attrs: { id: "modal" }, injectTo: "body-prepend" },
            ],
          },
        },
      ],
    }),
  ],
});
```

```html templates/index.html
<!doctype html>
<html lang="en">
  <head>
    <title><%= title %></title>
  </head>
  <body>
    <% for (const item of items) { %>
    <p><%= item %></p>
    <% } %>
  </body>
</html>
```

```html templates/admin.html
<!doctype html>
<html lang="en">
  <head>
    <title><%= title %></title>
  </head>
  <body></body>
</html>
```

### What is supported

- `entry`, `template`, `inject`, `minify` and `pages`, with their defaults.
- All of EJS, with every option through `ejsOptions`, async templates included.
- All `html-minifier-terser` options. The default preset is the original one.
- Templates outside the root or in `public`, and nested output names. Vite also copies everything in `public` to the output as it is, unrendered templates included, so a directory such as `templates` is a better place.
- History fallback for a single page.

Two options are new: `env: false` stops `.env` variables from reaching templates, and `discoverPages: true` also turns the other HTML files under the root into pages. `verbose: true` logs what the plugin did.

> [!WARNING]
> Like the original, this layer passes **every** variable in your `.env` files to the templates, also those without the `VITE_` prefix. A warning lists the names of such variables. Use `env: false` if you do not need them. The core plugin never reads `.env` files.

### What is different

- It is not a complete drop-in replacement. Unknown options are errors.
- One template cannot be used by several pages. Give each page a template and share the common part with an EJS `include`.
- Without `entry`, the scripts in the template are kept. `/src/main.ts` is only added to a single page that has no module script, and only if the file exists.
- With `entry`, all `<script type="module">` elements in the template are replaced by one for the entry, before `</body>`.
- Links between pages are not rewritten.

## Migration

### From v1

| v1 | v2 |
| --- | --- |
| `<%- key %>` | Still works and is still not escaped. Use `<%= key %>` unless the value is HTML |
| Undefined variables became an empty string | They are errors. Set `undefinedVariables: "empty"` to go back |
| `0` and `false` became an empty string | They become `0` and `false` |
| Placeholders in `<script>`, `<style>` and comments were replaced | They are left alone, with a warning in scripts and styles. Put the value in an attribute such as `data-name` and read it from there |
| `account.html` was built as `account.html` | It is built as `account/index.html`. Set `cleanUrls: false` to go back |
| Links such as `href="account.html"` | Use `/account/`. From `/account/`, `./setting.html` means `/account/setting.html`, which does not exist. Check `location.href` in scripts too |
| Files in `partials/` and files starting with `_` were pages | They are not. Use `include` or `excludePartials: false` |
| Any Node.js and Vite version | Node.js 22.12 or later, Vite 6 to 8 |

To keep v1's file names and links, set `cleanUrls: false`.

### From vite-plugin-html to the compatibility layer

| vite-plugin-html | `vite-plugin-multi-html/compat` |
| --- | --- |
| `entry`, `template` | Same |
| `inject.data`, `inject.tags`, `inject.ejsOptions` | Same |
| `pages` with `filename`, `template`, `entry`, `injectOptions` | Same, with one template for each page |
| `minify` | Same, with `html-minifier-terser` installed |
| `.env` variables in templates | Same, with a warning for private names |

### From the compatibility layer to the core

| Compatibility layer | Core |
| --- | --- |
| `pages` | Place the files where their URLs should be |
| `entry` | A `<script type="module">` in the HTML |
| `inject.data` | `variables` |
| `inject.tags` | HTML in the page or a partial |
| Loops and conditions in EJS | Not available. Stay on the compatibility layer for these pages |
| `.env` variables | Vite's `%VITE_NAME%`, or `variables` with Vite's `loadEnv` |
| `minify` | Not available |

## Which one to use

| If you want | Use |
| --- | --- |
| A few public env values in your HTML | Vite's own [`%VITE_NAME%`](https://vite.dev/guide/env-and-mode.html#html-constant-replacement), no plugin needed |
| Many HTML files as pages, with shared variables and partials | This plugin |
| EJS logic, injected tags or minified HTML on current Vite versions | This plugin's compatibility layer |
| An app that already works with `vite-plugin-html` | Stay, or change the import when you need to |
| Many pages made from one template | [`vite-plugin-virtual-mpa`](https://www.npmjs.com/package/vite-plugin-virtual-mpa) |

## Requirements

- Node.js 22.12 or later
- Vite 6, 7 or 8. The tests run on the lowest and the latest version
- ESM and CommonJS, both with types. With `require`, use `const { default: multiHtml } = require("vite-plugin-multi-html")`

How it works inside is described in [docs/DESIGN.md](https://github.com/betterlib/vite-plugin-multi-html/blob/main/docs/DESIGN.md).

## License

[MIT](https://github.com/betterlib/vite-plugin-multi-html/blob/main/LICENSE)
