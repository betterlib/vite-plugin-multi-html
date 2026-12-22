import {
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { normalizePath } from "vite";
import { describe, expect, it, onTestFinished } from "vitest";
import {
  parseVariables,
  renderTemplate,
  type UndefinedVariables,
  type Variables,
} from "./template";

const render = (
  html: string,
  {
    files = {},
    variables = {},
    undefinedVariables = "error",
    page = "index.html",
  }: {
    files?: Record<string, string>;
    variables?: Variables;
    undefinedVariables?: UndefinedVariables;
    page?: string;
  } = {}
) => {
  const root = normalizePath(
    realpathSync(mkdtempSync(path.join(tmpdir(), "template-")))
  );
  onTestFinished(() => rmSync(root, { recursive: true, force: true }));
  for (const [file, content] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    writeFileSync(path.join(root, file), content);
  }
  const warnings: string[] = [];
  const dependencies: string[] = [];
  const run = () =>
    renderTemplate({
      html,
      file: `${root}/${page}`,
      root,
      variables,
      undefinedVariables,
      addDependency: (file) =>
        dependencies.push(path.posix.relative(root, file)),
      warn: (message) => warnings.push(message),
    });
  return { run, warnings, dependencies };
};

describe("variables", () => {
  it("escapes <%= %> and keeps <%- %> raw", () => {
    const variables = { x: `<b title="a" data-b='c'>&</b>` };
    expect(render("<%= x %>|<%- x %>|<%=x%>", { variables }).run()).toBe(
      `&lt;b title=&#34;a&#34; data-b=&#39;c&#39;&gt;&amp;&lt;/b&gt;|<b title="a" data-b='c'>&</b>|&lt;b title=&#34;a&#34; data-b=&#39;c&#39;&gt;&amp;&lt;/b&gt;`
    );
  });

  it("outputs 0, false and an empty string", () => {
    expect(
      render("[<%= a %>][<%= b %>][<%= c %>]", {
        variables: { a: 0, b: false, c: "" },
      }).run()
    ).toBe("[0][false][]");
  });

  it("replaces attributes, title and textarea, but not comments, scripts and styles", () => {
    const { run, warnings } = render(
      `<html lang="<%= v %>" data-x='<%= v %>' <%= v %>><title><%= v %></title><!-- <%= v %> <%= gone %> --><script src="<%= v %>">"<%= v %>"; "<%= gone %>"</script><style>a{content:"<% if %>"}</style><textarea><%= v %></textarea>`,
      { variables: { v: "V" } }
    );
    expect(run()).toBe(
      `<html lang="V" data-x='V' V><title>V</title><!-- <%= v %> <%= gone %> --><script src="V">"<%= v %>"; "<%= gone %>"</script><style>a{content:"<% if %>"}</style><textarea>V</textarea>`
    );
    expect(warnings).toEqual([
      expect.stringMatching(/Variable "v" was not replaced at index\.html:1/),
    ]);
  });

  it("writes a literal <% for <%%", () => {
    expect(render("<code><%%= name %></code><title><%%</title>").run()).toBe(
      "<code><%= name %></code><title><%</title>"
    );
  });

  it("does not evaluate a value again", () => {
    const variables = { a: '<%= b %><%- include("secret.html") %>', b: "B" };
    expect(
      render("<%- a %>", {
        variables,
        files: { "secret.html": "secret" },
      }).run()
    ).toBe(variables.a);
  });

  it.each([
    ["a missing variable", {}],
    ["null", { title: null }],
    ["undefined", { title: undefined }],
  ])("treats %s as undefined", (_label, variables) => {
    const html = "<h1>\n<%= title %></h1>";
    expect(render(html, { variables }).run).toThrow(
      /Undefined variable "title" at index\.html:2 \(page index\.html\)/
    );
    const warned = render(html, { variables, undefinedVariables: "warn" });
    expect(warned.run()).toBe("<h1>\n</h1>");
    expect(warned.warnings).toHaveLength(1);
    const empty = render(html, { variables, undefinedVariables: "empty" });
    expect(empty.run()).toBe("<h1>\n</h1>");
    expect(empty.warnings).toEqual([]);
  });

  it("does not find inherited properties", () => {
    expect(render("<%= constructor %>").run).toThrow(
      /Undefined variable "constructor"/
    );
  });

  it.each([
    "<%= user.name %>",
    "<%= a + b %>",
    "<% if (a) { %>",
    "<%# note %>",
    "<%_ a _%>",
    "<%= a -%>",
    "<%= my-key %>",
    '<%= include("a.html") %>',
  ])("rejects %s", (html) => {
    expect(render(html, { variables: { a: 1, b: 1 } }).run).toThrow(
      /index\.html:1.*vite-plugin-multi-html\/compat/
    );
  });

  it("rejects an unclosed placeholder", () => {
    expect(render("a\n<%= title").run).toThrow(/Unclosed <% at index\.html:2/);
  });
});

describe("parseVariables", () => {
  it.each([
    ["a promise", Promise.resolve({}), /synchronous/],
    ["an array", [], /must be an object/],
    ["null", null, /must be an object/],
    [
      "a nested object",
      { user: { name: "x" } },
      /unsupported value for "user"/,
    ],
    ["the reserved name", { include: "x" }, /"include", which is reserved/],
  ])("rejects %s", (_label, input, message) => {
    expect(() => parseVariables(input, "variables")).toThrow(message);
  });
});

describe("includes", () => {
  it("resolves relative and root paths, adds .html and accepts both quotes", () => {
    const { run, dependencies } = render(
      `<%- include("../partials/header.html") %><%- include('/partials/footer') %>`,
      {
        page: "guide/index.html",
        files: {
          "partials/header.html": '[header <%- include("logo") %>]',
          "partials/logo.html": "logo",
          "partials/footer.html": "[footer]",
        },
      }
    );
    expect(run()).toBe("[header logo][footer]");
    expect(dependencies).toEqual([
      "partials/header.html",
      "partials/logo.html",
      "partials/footer.html",
    ]);
  });

  it("uses the variables of the page and reports the line in the partial", () => {
    const files = { "a.html": "one\n<%= title %>" };
    expect(
      render('<%- include("a") %>', { files, variables: { title: "T" } }).run()
    ).toBe("one\nT");
    expect(render('\n\n\n<%- include("a") %>', { files }).run).toThrow(
      /at a\.html:2 \(page index\.html\)/
    );
  });

  it("includes the same partial twice", () => {
    expect(
      render('<%- include("a") %><%- include("a") %>', {
        files: { "a.html": "A" },
      }).run()
    ).toBe("AA");
  });

  it("reports a cycle with its path", () => {
    const files = {
      "a.html": '<%- include("b") %>',
      "b.html": '\n<%- include("a") %>',
    };
    expect(render('<%- include("a") %>', { files }).run).toThrow(
      "Circular include at b.html:2: a.html -> b.html -> a.html"
    );
  });

  it("reports a missing file with the including line, and still depends on it", () => {
    const { run, dependencies } = render('\n<%- include("nope") %>');
    expect(run).toThrow(
      /Cannot include "nope" at index\.html:2\. nope\.html could not be read/
    );
    expect(dependencies).toEqual(["nope.html"]);
  });

  it.each([
    ["../outside.html", /outside Vite's root/],
    ["/../outside.html", /outside Vite's root/],
    ["https://example.com/a.html", /URLs/],
    ["//example.com/a.html", /URLs/],
    ["a.html?x", /Queries and hashes/],
    ["a.html#x", /Queries and hashes/],
    ["a\\b.html", /separate directories/],
    ["a.txt", /Only \.html/],
    ["", /empty/],
  ])("rejects the path %s", (request, message) => {
    expect(render(`<%- include("${request}") %>`).run).toThrow(message);
  });

  it.each([
    'include("a", { b: 1 })',
    'include("a", "b")',
    "include(name)",
    'include("a" + "b")',
    "include",
  ])("rejects <%%- %s %%> and points to the compatibility layer", (code) => {
    expect(render(`<%- ${code} %>`, { files: { "a.html": "A" } }).run).toThrow(
      /Unsupported include at index\.html:1.*compat/
    );
  });

  it("leaves includes in comments, scripts, styles, textarea and title as they are", () => {
    const include = '<%- include("nope") %>';
    const html = `<title>${include}</title><!-- ${include} --><script>${include}</script><style>${include}</style><textarea>${include}</textarea>`;
    const { run, warnings } = render(html);
    expect(run()).toBe(html);
    expect(warnings).toHaveLength(4);
  });

  it("rejects an include inside a tag", () => {
    expect(render('<a title="<%- include("a") %>">').run).toThrow(
      /not supported inside a tag/
    );
  });
});
