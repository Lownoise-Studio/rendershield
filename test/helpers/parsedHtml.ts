import { parse, type DefaultTreeAdapterMap } from "parse5";

type HtmlNode = DefaultTreeAdapterMap["node"];

function isElement(
  node: HtmlNode
): node is DefaultTreeAdapterMap["element"] {
  return "attrs" in node && "childNodes" in node && node.nodeName !== "#document";
}

function isParent(
  node: HtmlNode
): node is DefaultTreeAdapterMap["parentNode"] {
  return "childNodes" in node;
}

export function walkParsedHtml(html: string, visit: (node: HtmlNode) => void): void {
  const walk = (node: HtmlNode): void => {
    visit(node);
    if (isParent(node)) {
      for (const child of node.childNodes) walk(child);
    }
  };
  walk(parse(html));
}

function nodeText(node: HtmlNode): string {
  if (node.nodeName === "#text") {
    return "value" in node ? node.value : "";
  }
  if (!isParent(node)) return "";
  return node.childNodes.map(nodeText).join("");
}

function attr(node: DefaultTreeAdapterMap["element"], name: string): string | undefined {
  return node.attrs.find((a) => a.name === name)?.value;
}

/** JSON-LD objects extracted by an HTML parser, then JSON.parse. */
export function parsedJsonLdFromHtml(html: string): unknown[] {
  const out: unknown[] = [];
  walkParsedHtml(html, (node) => {
    if (!isElement(node) || node.tagName !== "script") return;
    const type = attr(node, "type")?.trim().toLowerCase();
    if (type !== "application/ld+json") return;
    out.push(JSON.parse(nodeText(node)));
  });
  return out;
}

/** Raw JSON-LD script text as the HTML parser saw it (before JSON.parse). */
export function jsonLdScriptTextsFromHtml(html: string): string[] {
  const out: string[] = [];
  walkParsedHtml(html, (node) => {
    if (!isElement(node) || node.tagName !== "script") return;
    const type = attr(node, "type")?.trim().toLowerCase();
    if (type !== "application/ld+json") return;
    out.push(nodeText(node));
  });
  return out;
}

export function elementTextsFromHtml(html: string, tagName: string): string[] {
  const out: string[] = [];
  walkParsedHtml(html, (node) => {
    if (!isElement(node) || node.tagName !== tagName) return;
    out.push(nodeText(node));
  });
  return out;
}

export function metaContentFromHtml(html: string, name: string): string[] {
  const out: string[] = [];
  walkParsedHtml(html, (node) => {
    if (!isElement(node) || node.tagName !== "meta") return;
    if (attr(node, "name")?.toLowerCase() !== name.toLowerCase()) return;
    out.push(attr(node, "content") ?? "");
  });
  return out;
}

export function scriptCountFromHtml(html: string): number {
  let count = 0;
  walkParsedHtml(html, (node) => {
    if (isElement(node) && node.tagName === "script") count += 1;
  });
  return count;
}
