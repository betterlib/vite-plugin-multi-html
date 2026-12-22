import { describe, expect, it } from "vitest";
import { scanHtml } from "./html-scanner";

const placeholders = (html: string) =>
  [...scanHtml(html, { template: true })].flatMap((token) =>
    token.kind === "placeholder"
      ? [`${token.place}:${html.slice(token.start, token.end)}`]
      : []
  );
const tags = (html: string) =>
  [...scanHtml(html)].flatMap((token) =>
    token.kind === "tag" ? [`${token.closing ? "/" : ""}${token.name}`] : []
  );

describe("scanHtml", () => {
  it.each([
    [
      "quotes inside a placeholder",
      `<a title="<%= "x>" %>" b><%= y %>`,
      ['attribute:<%= "x>" %>', "text:<%= y %>"],
    ],
    [
      "> inside quotes",
      `<a title="a > <b" href='<%= x %>'><%= y %>`,
      ["attribute:<%= x %>", "text:<%= y %>"],
    ],
    [
      "an unquoted value",
      "<a href=<%= x %>/b><%= y %>",
      ["attribute:<%= x %>", "text:<%= y %>"],
    ],
    ["a stray quote", `<a b"c><%= y %>`, ["text:<%= y %>"]],
    [
      "short comments",
      "<!--><%= a %><!---><%= b %><!-- <%= c %> -->",
      ["text:<%= a %>", "text:<%= b %>"],
    ],
    ["an unclosed comment", "<!-- <%= a %>", []],
    [
      "upper case elements",
      "<SCRIPT><%= a %></Script ><%= b %>",
      ["raw:<%= a %>", "text:<%= b %>"],
    ],
    [
      "a similar closing tag",
      "<title></titles><%= a %></title>",
      ["escapable:<%= a %>"],
    ],
    [
      "self-closing SVG elements",
      "<svg><style/><%= a %></svg>",
      ["text:<%= a %>"],
    ],
    [
      "self-closing HTML scripts",
      "<script/><%= a %></script>",
      ["raw:<%= a %>"],
    ],
    [
      "a tag name",
      "<h<%= a %>>x</h<%= b %>>",
      ["attribute:<%= a %>", "attribute:<%= b %>"],
    ],
    [
      "an unclosed <% in a script",
      "<script>a <%b</script><%= c %>",
      ["raw:<%b", "text:<%= c %>"],
    ],
    ["a comparison in text", "1 < 2 <%= a %>", ["text:<%= a %>"]],
  ])("handles %s", (_label, html, expected) => {
    expect(placeholders(html)).toEqual(expected);
  });

  it("does not report tags in scripts and comments", () => {
    expect(tags("<p><script>'<b>'</script><!-- <i> --></p>")).toEqual([
      "p",
      "script",
      "/script",
      "/p",
    ]);
  });
});
