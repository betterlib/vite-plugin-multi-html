import path from "node:path";
import { pluginError } from "../messages";
import { loadOptionalPeer } from "./load-peer";
import type { EjsOptions } from "./options";

type Ejs = {
  render: (
    template: string,
    data: Record<string, unknown>,
    options: EjsOptions
  ) => string | Promise<string>;
};

type RenderEjsOptions = {
  html: string;
  file: string;
  root: string;
  data: Record<string, unknown>;
  ejsOptions: EjsOptions;
  addDependency: (file: string) => void;
};

export const renderEjs = async ({
  html,
  file,
  root,
  data,
  ejsOptions,
  addDependency,
}: RenderEjsOptions) => {
  const { openDelimiter = "<", delimiter = "%", includer } = ejsOptions;
  if (!html.includes(openDelimiter + delimiter)) return html;

  const loaded = await loadOptionalPeer("ejs", () => import("ejs"));
  if (!loaded) {
    throw pluginError(
      `${file} uses EJS, but the package "ejs" is not installed. Run: npm install -D ejs`
    );
  }
  const ejs = ((loaded as { default?: unknown }).default ?? loaded) as Ejs;
  return ejs.render(html, data, {
    filename: file,
    root,
    ...ejsOptions,
    includer: (originalPath, parsedPath) => {
      const result = includer?.(originalPath, parsedPath);
      const included = result?.filename ?? parsedPath;
      if (included) addDependency(path.resolve(included));
      else if (result?.template === undefined) {
        throw new Error(`Could not find the include file "${originalPath}"`);
      }
      return result;
    },
  });
};
