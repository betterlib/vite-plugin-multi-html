import { readFileSync } from "node:fs";
import path from "node:path";
import { normalizePath } from "vite";
import { scanHtml } from "./html-scanner";
import { pluginError } from "./messages";

export type VariableValue = string | number | boolean | null | undefined;
export type Variables = Readonly<Record<string, VariableValue>>;
export type UndefinedVariables = "error" | "warn" | "empty";

const VARIABLE = /^([=-])\s*([\p{ID_Start}$_][\p{ID_Continue}$]*)\s*$/u;
const INCLUDE = /^[=-]?\s*include\b/;
const INCLUDE_LITERAL = /^-\s*include\s*\(\s*(["'])([^"']*)\1\s*\)\s*;?$/;

const ESCAPES: Readonly<Record<string, string>> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&#34;",
  "'": "&#39;",
};

const escapeHtml = (value: string) =>
  value.replace(/[&<>"']/g, (char) => ESCAPES[char]);

const lineAt = (source: string, offset: number) =>
  source.slice(0, offset).split("\n").length;

const isVariableValue = (value: unknown): value is VariableValue =>
  value === null ||
  ["string", "number", "boolean", "undefined"].includes(typeof value);

/** Checks what users pass or return as variables, before any page is rendered with it. */
export const parseVariables = (input: unknown, label: string): Variables => {
  if (input instanceof Promise) {
    throw pluginError(
      `${label} returned a promise. The variables function must be synchronous.`
    );
  }
  if (typeof input !== "object" || input === null || Array.isArray(input)) {
    throw pluginError(`${label} must be an object of variables.`);
  }
  for (const [key, value] of Object.entries(input)) {
    if (key === "include") {
      throw pluginError(
        `${label} defines "include", which is reserved for including partials. Use another name.`
      );
    }
    if (!isVariableValue(value)) {
      throw pluginError(
        `${label} has an unsupported value for "${key}". Use a string, number, boolean, null or undefined.`
      );
    }
  }
  return input as Variables;
};

type Slice = { file: string; source: string; start: number; end: number };

type RenderTemplateOptions = {
  html: string;
  file: string;
  root: string;
  variables: Variables;
  undefinedVariables: UndefinedVariables;
  addDependency: (file: string) => void;
  warn: (message: string) => void;
};

export const renderTemplate = ({
  html,
  file: pageFile,
  root,
  variables,
  undefinedVariables,
  addDependency,
  warn,
}: RenderTemplateOptions) => {
  const display = (file: string) => normalizePath(path.relative(root, file));
  const at = (file: string, source: string, offset: number) =>
    `${display(file)}:${lineAt(source, offset)}`;

  const resolveInclude = (request: string, file: string, where: string) => {
    const fail = (reason: string) =>
      pluginError(`Cannot include "${request}" at ${where}. ${reason}`);
    if (request === "") throw fail("The path is empty.");
    if (/^(?:[a-z][a-z\d+.-]+:|\/\/)/i.test(request)) {
      throw fail("URLs are not supported.");
    }
    if (/[?#]/.test(request)) {
      throw fail("Queries and hashes are not supported.");
    }
    if (request.includes("\\")) throw fail('Use "/" to separate directories.');
    const extension = path.posix.extname(request);
    if (extension !== "" && extension !== ".html") {
      throw fail("Only .html files can be included.");
    }
    const target = normalizePath(
      path.join(
        request.startsWith("/") ? root : path.dirname(file),
        extension === "" ? `${request}.html` : request
      )
    );
    if (!target.startsWith(root.endsWith("/") ? root : `${root}/`)) {
      throw fail("The file is outside Vite's root.");
    }
    return target;
  };

  const expandIncludes = (
    source: string,
    file: string,
    ancestors: readonly string[]
  ): Slice[] => {
    const slices: Slice[] = [];
    let copied = 0;
    for (const token of scanHtml(source, { template: true })) {
      if (token.kind !== "placeholder") continue;
      const code = source.slice(token.start + 2, token.end - 2).trim();
      if (!token.closed || !INCLUDE.test(code)) continue;
      const where = at(file, source, token.start);
      if (token.place === "attribute") {
        throw pluginError(
          `include is not supported inside a tag (${where}). Use a variable for attribute values.`
        );
      }
      if (token.place !== "text") {
        warn(
          `include was left as is at ${where}, because it is inside <title>, <textarea>, <script> or <style>.`
        );
        continue;
      }
      const request = INCLUDE_LITERAL.exec(code)?.[2];
      if (request === undefined) {
        throw pluginError(
          `Unsupported include at ${where}. Write <%- include("path.html") %> with one string literal. For locals or expressions, use EJS through vite-plugin-multi-html/compat.`
        );
      }
      const target = resolveInclude(request, file, where);
      addDependency(target);
      if (ancestors.includes(target)) {
        const cycle = [...ancestors.slice(ancestors.indexOf(target)), target];
        throw pluginError(
          `Circular include at ${where}: ${cycle.map(display).join(" -> ")}`
        );
      }
      const partial = (() => {
        try {
          return readFileSync(target, "utf8").replace(/^\uFEFF/, "");
        } catch (error) {
          throw pluginError(
            `Cannot include "${request}" at ${where}. ${display(target)} could not be read.`,
            error
          );
        }
      })();
      slices.push(
        { file, source, start: copied, end: token.start },
        ...expandIncludes(partial, target, [...ancestors, target])
      );
      copied = token.end;
    }
    slices.push({ file, source, start: copied, end: source.length });
    return slices;
  };

  const slices = expandIncludes(html, pageFile, [pageFile]);
  const expanded = slices
    .map(({ source, start, end }) => source.slice(start, end))
    .join("");

  const locate = (offset: number) => {
    let passed = 0;
    for (const { file, source, start, end } of slices) {
      if (offset < passed + end - start) {
        return at(file, source, start + offset - passed);
      }
      passed += end - start;
    }
    return display(pageFile);
  };

  const output: string[] = [];
  let copied = 0;
  const replace = (start: number, end: number, value: string) => {
    output.push(expanded.slice(copied, start), value);
    copied = end;
  };

  for (const token of scanHtml(expanded, { template: true })) {
    if (token.kind === "tag") continue;
    if (token.kind === "escape") {
      if (token.place !== "raw") replace(token.start, token.end, "<%");
      continue;
    }
    const code = expanded.slice(token.start + 2, token.end - 2).trim();
    const variable = VARIABLE.exec(code);

    if (token.place === "raw") {
      if (variable && Object.hasOwn(variables, variable[2])) {
        warn(
          `Variable "${variable[2]}" was not replaced at ${locate(token.start)}, because it is inside <script> or <style>. Put it in an attribute such as data-${variable[2].toLowerCase()} and read it from there.`
        );
      }
      continue;
    }
    if (!token.closed) {
      throw pluginError(
        `Unclosed <% at ${locate(token.start)}. Write <%% for a literal <%.`
      );
    }
    if (token.place === "escapable" && INCLUDE.test(code)) continue;
    if (!variable) {
      throw pluginError(
        `Unsupported syntax <%${expanded.slice(token.start + 2, token.end)} at ${locate(token.start)}. Only <%= name %>, <%- name %> and <%- include("path.html") %> are supported. Write <%% for a literal <%, or use EJS through vite-plugin-multi-html/compat.`
      );
    }

    const [, mode, key] = variable;
    const value = Object.hasOwn(variables, key) ? variables[key] : undefined;
    if (value === undefined || value === null) {
      const message = `Undefined variable "${key}" at ${locate(token.start)} (page ${display(pageFile)}).`;
      if (undefinedVariables === "error") {
        throw pluginError(
          `${message} Define it in "variables", or set undefinedVariables to "warn" or "empty".`
        );
      }
      if (undefinedVariables === "warn") warn(message);
      replace(token.start, token.end, "");
      continue;
    }
    replace(
      token.start,
      token.end,
      mode === "=" ? escapeHtml(String(value)) : String(value)
    );
  }
  output.push(expanded.slice(copied));
  return output.join("");
};
