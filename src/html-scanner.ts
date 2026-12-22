export type Attribute = {
  name: string;
  value: string;
  valueStart: number;
  valueEnd: number;
};

/** Where a placeholder was found. "escapable" is `<title>` and `<textarea>`, "raw" is `<script>` and `<style>`. */
export type Place = "text" | "attribute" | "escapable" | "raw";

export type TagToken = {
  kind: "tag";
  name: string;
  closing: boolean;
  start: number;
  end: number;
  attributes: Attribute[];
};

export type PlaceholderToken = {
  kind: "placeholder";
  place: Place;
  start: number;
  end: number;
  closed: boolean;
};

export type EscapeToken = {
  kind: "escape";
  place: Place;
  start: number;
  end: number;
};

export type HtmlToken = TagToken | PlaceholderToken | EscapeToken;

const ELEMENT_PLACES = new Map<string, Place>([
  ["script", "raw"],
  ["style", "raw"],
  ["title", "escapable"],
  ["textarea", "escapable"],
]);

const TAG_NAME = /<(\/?)([a-zA-Z][^\s/><]*)/y;
const WHITESPACE = /\s/;

const readTemplateToken = (
  html: string,
  start: number,
  place: Place,
  limit: number
): PlaceholderToken | EscapeToken => {
  if (html.startsWith("<%%", start)) {
    return { kind: "escape", place, start, end: start + 3 };
  }
  const close = html.indexOf("%>", start + 2);
  const closed = close !== -1 && close + 2 <= limit;
  return {
    kind: "placeholder",
    place,
    start,
    end: closed ? close + 2 : limit,
    closed,
  };
};

/**
 * Walks HTML without building a tree.
 *
 * With `template: true` it also reports `<% %>` and treats it as one unit, so
 * quotes inside a placeholder do not end the attribute around it.
 * Comments are skipped completely.
 */
export function* scanHtml(
  html: string,
  { template = false }: { template?: boolean } = {}
): Generator<HtmlToken, void> {
  let position = 0;
  let foreignDepth = 0;

  const atTemplate = () => template && html.startsWith("<%", position);

  function* readTemplate(place: Place, limit = html.length) {
    const token = readTemplateToken(html, position, place, limit);
    position = token.end;
    yield token;
  }

  const skipWhitespace = () => {
    while (position < html.length && WHITESPACE.test(html[position])) {
      position++;
    }
  };

  function* readAttributeValue() {
    const quote = html[position];
    const quoted = quote === '"' || quote === "'";
    if (quoted) position++;
    const valueStart = position;
    while (position < html.length) {
      if (atTemplate()) {
        yield* readTemplate("attribute");
        continue;
      }
      const char = html[position];
      if (quoted ? char === quote : char === ">" || WHITESPACE.test(char)) {
        break;
      }
      position++;
    }
    const valueEnd = position;
    if (quoted) position++;
    return { valueStart, valueEnd };
  }

  function* readAttributes() {
    const attributes: Attribute[] = [];
    while (position < html.length && html[position] !== ">") {
      if (atTemplate()) {
        yield* readTemplate("attribute");
        continue;
      }
      if (/[\s/=]/.test(html[position])) {
        position++;
        continue;
      }
      const nameStart = position;
      while (
        position < html.length &&
        !/[\s/>=]/.test(html[position]) &&
        !atTemplate()
      ) {
        position++;
      }
      const name = html.slice(nameStart, position).toLowerCase();
      skipWhitespace();
      if (html[position] !== "=") {
        attributes.push({
          name,
          value: "",
          valueStart: position,
          valueEnd: position,
        });
        continue;
      }
      position++;
      skipWhitespace();
      const { valueStart, valueEnd } = yield* readAttributeValue();
      attributes.push({
        name,
        value: html.slice(valueStart, valueEnd),
        valueStart,
        valueEnd,
      });
    }
    position = Math.min(position + 1, html.length);
    return attributes;
  }

  function* readElementContent(name: string, place: Place) {
    const closingTag = new RegExp(`</${name}(?=[\\s/>])`, "gi");
    closingTag.lastIndex = position;
    const contentEnd = closingTag.exec(html)?.index ?? html.length;
    while (template) {
      const next = html.indexOf("<%", position);
      if (next === -1 || next >= contentEnd) break;
      position = next;
      yield* readTemplate(place, contentEnd);
    }
    position = contentEnd;
  }

  while (position < html.length) {
    position = html.indexOf("<", position);
    if (position === -1) return;

    if (atTemplate()) {
      yield* readTemplate("text");
      continue;
    }
    if (html.startsWith("<!--", position)) {
      // Starting two characters in also accepts the short forms <!--> and <!--->.
      const close = html.indexOf("-->", position + 2);
      if (close === -1) return;
      position = close + 3;
      continue;
    }

    const start = position;
    TAG_NAME.lastIndex = position;
    const match = TAG_NAME.exec(html);
    if (!match) {
      position++;
      continue;
    }
    const closing = match[1] === "/";
    const name = match[2].toLowerCase();
    position = TAG_NAME.lastIndex;
    const attributes = yield* readAttributes();
    yield { kind: "tag", name, closing, start, end: position, attributes };

    const selfClosing = html[position - 2] === "/";
    if (name === "svg" || name === "math") {
      if (closing) foreignDepth = Math.max(0, foreignDepth - 1);
      else if (!selfClosing) foreignDepth++;
    }
    const place = ELEMENT_PLACES.get(name);
    // HTML ignores "/>" on these elements, but SVG and MathML honour it.
    if (place && !closing && !(selfClosing && foreignDepth > 0)) {
      yield* readElementContent(name, place);
    }
  }
}
