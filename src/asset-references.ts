import { statSync } from "node:fs";
import path from "node:path";
import { normalizePath } from "vite";
import { scanHtml, type TagToken } from "./html-scanner";

/** The attributes that Vite's build resolves from the source file. Links between pages are not among them. */
const ASSET_ATTRIBUTES: Readonly<Record<string, readonly string[]>> = {
  audio: ["src"],
  embed: ["src"],
  image: ["href", "xlink:href"],
  img: ["src", "srcset"],
  input: ["src"],
  link: ["href", "imagesrcset"],
  meta: ["content"],
  object: ["data"],
  script: ["src"],
  source: ["src", "srcset"],
  track: ["src"],
  use: ["href", "xlink:href"],
  video: ["src", "poster"],
};

/** Vite resolves the content of these `<meta>` names and properties only. */
const ASSET_META =
  /^(?:msapplication-(?:tileimage|config|(?:square70x70|square150x150|wide310x150|square310x310)logo)|twitter:image|og:(?:image(?::url|:secure_url)?|(?:audio|video)(?::secure_url)?))$/i;
const ASSET_LINK =
  /\b(?:stylesheet|icon|apple-touch-icon|manifest|preload|modulepreload)\b/i;
const RELATIVE_REFERENCE = /^(?![a-z][a-z\d+.-]*:|[/\\#?])/i;
const SRCSET_CANDIDATE = /((?:^|,)\s*)([^\s,]\S*?)(?=,?(?:\s|$))/g;

const decodeReference = (reference: string) => {
  const unescaped = reference.replaceAll("&amp;", "&");
  try {
    return decodeURIComponent(unescaped);
  } catch {
    return unescaped;
  }
};

const attributeOf = (tag: TagToken, name: string) =>
  tag.attributes.find((attribute) => attribute.name === name)?.value;

type RebaseOptions = {
  html: string;
  sourceDirectory: string;
  /** Returns the new path of an existing file. The query and hash are kept. */
  rebase: (file: string) => string;
  /** Called for a reference that the browser will resolve from the page's URL. */
  onUnresolved?: (reference: string) => void;
};

export const rebaseAssetReferences = ({
  html,
  sourceDirectory,
  rebase,
  onUnresolved,
}: RebaseOptions) => {
  const output: string[] = [];
  let copied = 0;

  for (const tag of scanHtml(html)) {
    if (tag.kind !== "tag" || tag.closing) continue;
    if (!Object.hasOwn(ASSET_ATTRIBUTES, tag.name)) continue;
    if (attributeOf(tag, "vite-ignore") !== undefined) continue;
    const isOtherMeta =
      tag.name === "meta" &&
      ![attributeOf(tag, "name"), attributeOf(tag, "property")].some((key) =>
        ASSET_META.test(key?.trim() ?? "")
      );
    if (isOtherMeta) continue;

    // Vite leaves classic scripts to the browser, in dev as well as in the build.
    const isClassicScript =
      tag.name === "script" &&
      attributeOf(tag, "type")?.toLowerCase() !== "module";
    const isReported =
      tag.name !== "link" || ASSET_LINK.test(attributeOf(tag, "rel") ?? "");

    const rebaseReference = (reference: string) => {
      if (reference === "" || !RELATIVE_REFERENCE.test(reference)) {
        return reference;
      }
      const suffixStart = reference.search(/[?#]/);
      const pathname =
        suffixStart === -1 ? reference : reference.slice(0, suffixStart);
      const file = normalizePath(
        path.resolve(sourceDirectory, decodeReference(pathname))
      );
      const exists = statSync(file, { throwIfNoEntry: false })?.isFile();
      if (!exists || isClassicScript) {
        if (isReported) onUnresolved?.(reference);
        return reference;
      }
      return rebase(file) + reference.slice(pathname.length);
    };

    for (const attribute of tag.attributes) {
      if (!ASSET_ATTRIBUTES[tag.name].includes(attribute.name)) continue;
      const value = attribute.value.trim();
      const rebased = attribute.name.endsWith("srcset")
        ? value.replace(
            SRCSET_CANDIDATE,
            (_, separator: string, reference: string) =>
              separator + rebaseReference(reference)
          )
        : rebaseReference(value);
      if (rebased === value) continue;
      output.push(html.slice(copied, attribute.valueStart), rebased);
      copied = attribute.valueEnd;
    }
  }
  output.push(html.slice(copied));
  return output.join("");
};
