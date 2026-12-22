import { withoutHtmlExtension } from "./page";

export type UrlResolution =
  | { kind: "page"; outputPath: string }
  | { kind: "redirect"; pathname: string; missingInBuild: boolean };

/**
 * Maps a decoded path without `base` to a page or to the page's canonical URL.
 * Dev passes the page list as `exists`, preview passes the output directory.
 */
export const resolveUrl = (
  pathname: string,
  {
    exists,
    cleanUrls,
  }: { exists: (outputPath: string) => boolean; cleanUrls: boolean }
): UrlResolution | undefined => {
  const request = pathname.slice(1);
  if (request === "" || request.endsWith("/")) {
    const outputPath = `${request}index.html`;
    return exists(outputPath) ? { kind: "page", outputPath } : undefined;
  }
  if (request.endsWith(".html")) {
    if (exists(request)) return { kind: "page", outputPath: request };
    const directory = withoutHtmlExtension(request);
    return cleanUrls && exists(`${directory}/index.html`)
      ? { kind: "redirect", pathname: `/${directory}/`, missingInBuild: true }
      : undefined;
  }
  if (exists(`${request}.html`)) {
    return {
      kind: "redirect",
      pathname: `/${request}.html`,
      missingInBuild: false,
    };
  }
  return exists(`${request}/index.html`)
    ? { kind: "redirect", pathname: `/${request}/`, missingInBuild: false }
    : undefined;
};
