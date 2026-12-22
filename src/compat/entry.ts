import { scanHtml } from "../html-scanner";

export const toEntryUrl = (entry: string) =>
  /^(?:[a-z][a-z\d+.-]+:|\/)/i.test(entry)
    ? entry
    : `/${entry.replace(/^(?:\.\/)+/, "")}`;

const findModuleScripts = (html: string) => {
  const scripts: { start: number; end: number }[] = [];
  let openedAt: number | undefined;
  for (const token of scanHtml(html)) {
    if (token.kind !== "tag" || token.name !== "script") continue;
    if (token.closing) {
      if (openedAt !== undefined) {
        scripts.push({ start: openedAt, end: token.end });
      }
      openedAt = undefined;
      continue;
    }
    const type = token.attributes.find(({ name }) => name === "type")?.value;
    openedAt =
      type?.trim().toLowerCase() === "module" ? token.start : undefined;
  }
  return scripts;
};

const findInsertPosition = (html: string) => {
  const closingTags = [...scanHtml(html)].flatMap((token) =>
    token.kind === "tag" && token.closing ? [token] : []
  );
  const position = (name: string) =>
    closingTags.findLast((tag) => tag.name === name)?.start;
  return position("body") ?? position("html") ?? html.length;
};

export const hasModuleScript = (html: string) =>
  findModuleScripts(html).length > 0;

/** Replaces all module scripts with one for `entry`. Comments and classic scripts are kept. */
export const replaceEntry = (html: string, entry: string) => {
  const scripts = findModuleScripts(html);
  const removed = scripts.map(({ start, end }) => html.slice(start, end));
  const remaining = scripts
    .toReversed()
    .reduce(
      (result, { start, end }) => result.slice(0, start) + result.slice(end),
      html
    );
  const position = findInsertPosition(remaining);
  const source = toEntryUrl(entry)
    .replaceAll("&", "&amp;")
    .replaceAll('"', "&#34;");
  return {
    html: `${remaining.slice(0, position)}<script type="module" src="${source}"></script>\n${remaining.slice(position)}`,
    removed,
  };
};
