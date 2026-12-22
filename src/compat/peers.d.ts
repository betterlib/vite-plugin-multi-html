// Declared here so that the published types do not depend on @types packages of optional peers.
declare module "ejs" {
  export const render: unknown;
}

declare module "html-minifier-terser" {
  export const minify: (
    html: string,
    options: Record<string, unknown>
  ) => Promise<string>;
}
