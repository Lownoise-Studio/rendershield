import { MarkdownDoc, RenderShieldConfig, SchemaType } from "../types.js";

function escapeHtml(s: string): string {
  return s
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

function joinUrl(base: string, pathname: string): string {
  const b = base.endsWith("/") ? base.slice(0, -1) : base;
  const p = pathname.startsWith("/") ? pathname : `/${pathname}`;
  return b + p;
}

function resolveSchemaType(cfg: RenderShieldConfig, doc: MarkdownDoc): SchemaType {
  const collection = cfg.content.markdown.collections.find((c) => c.name === doc.collection);
  return collection?.schemaType ?? "Article";
}

function buildJsonLd(
  schemaType: SchemaType,
  cfg: RenderShieldConfig,
  doc: MarkdownDoc,
  canonicalUrl: string,
  ogImageUrl: string
): Record<string, unknown> {
  const base = {
    "@context": "https://schema.org",
    "@type": schemaType,
    mainEntityOfPage: canonicalUrl,
    image: ogImageUrl,
  };

  if (schemaType === "WebPage") {
    return { ...base, name: doc.title };
  }

  return {
    ...base,
    headline: doc.title,
    author: { "@type": "Person", name: cfg.site.authorName },
    datePublished: doc.datePublished,
  };
}

/**
 * Serialize JSON-LD for an HTML `<script type="application/ld+json">` body.
 *
 * `JSON.stringify` already escapes quotes, reverse solidus, and C0 controls.
 * HTML-sensitive characters are encoded as JSON unicode escapes so an HTML
 * parser cannot treat JSON text as markup. `JSON.parse` recovers the original
 * values in both pretty and compact pages.
 */
function serializeJsonLdForHtmlScript(value: unknown): string {
  return JSON.stringify(value)
    .replace(/</g, "\\u003c")
    .replace(/>/g, "\\u003e")
    .replace(/&/g, "\\u0026");
}

type PageParts = {
  title: string;
  description: string;
  robots?: string;
  canonicalUrl: string;
  ogType: string;
  docTitle: string;
  ogImageUrl: string;
  jsonLdScript: string;
  noSnippet: boolean;
  datePublished: string;
  htmlContent: string;
};

function robotsMeta(robots: string | undefined): string {
  return robots ? `<meta name="robots" content="${escapeHtml(robots)}">` : "";
}

function jsonLdTag(scriptBody: string): string {
  return `<script type="application/ld+json">${scriptBody}</script>`;
}

/**
 * Compact chrome only. Interpolated Markdown HTML and JSON-LD are concatenated
 * unchanged so whitespace-sensitive content and JSON string values survive.
 */
function renderCompactPageHtml(parts: PageParts): string {
  const chrome: string[] = [
    `<!doctype html>`,
    `<html lang="en">`,
    `<head>`,
    `<meta charset="utf-8">`,
    `<meta name="viewport" content="width=device-width, initial-scale=1">`,
    `<title>${escapeHtml(parts.title)}</title>`,
    `<meta name="description" content="${escapeHtml(parts.description)}">`,
  ];
  const robots = robotsMeta(parts.robots);
  if (robots) chrome.push(robots);
  chrome.push(
    `<link rel="canonical" href="${escapeHtml(parts.canonicalUrl)}">`,
    `<meta property="og:type" content="${parts.ogType}">`,
    `<meta property="og:title" content="${escapeHtml(parts.docTitle)}">`,
    `<meta property="og:description" content="${escapeHtml(parts.description)}">`,
    `<meta property="og:image" content="${escapeHtml(parts.ogImageUrl)}">`,
    `<meta property="og:url" content="${escapeHtml(parts.canonicalUrl)}">`,
    `<meta name="twitter:card" content="summary_large_image">`,
    `<meta name="twitter:title" content="${escapeHtml(parts.docTitle)}">`,
    `<meta name="twitter:description" content="${escapeHtml(parts.description)}">`,
    `<meta name="twitter:image" content="${escapeHtml(parts.ogImageUrl)}">`,
    jsonLdTag(parts.jsonLdScript),
    `</head>`,
    `<body>`,
    `<main>`,
    `<article>`
  );
  if (parts.noSnippet) chrome.push(`<section data-nosnippet>`);
  chrome.push(
    `<header>`,
    `<h1>${escapeHtml(parts.docTitle)}</h1>`,
    `<p><time datetime="${escapeHtml(parts.datePublished)}">${escapeHtml(parts.datePublished)}</time></p>`,
    `</header>`,
    parts.htmlContent
  );
  if (parts.noSnippet) chrome.push(`</section>`);
  chrome.push(`</article>`, `</main>`, `</body>`, `</html>`);
  return chrome.join("");
}

function renderPrettyPageHtml(parts: PageParts): string {
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">

  <title>${escapeHtml(parts.title)}</title>
  <meta name="description" content="${escapeHtml(parts.description)}">
  ${robotsMeta(parts.robots)}
  <link rel="canonical" href="${escapeHtml(parts.canonicalUrl)}">

  <meta property="og:type" content="${parts.ogType}">
  <meta property="og:title" content="${escapeHtml(parts.docTitle)}">
  <meta property="og:description" content="${escapeHtml(parts.description)}">
  <meta property="og:image" content="${escapeHtml(parts.ogImageUrl)}">
  <meta property="og:url" content="${escapeHtml(parts.canonicalUrl)}">

  <meta name="twitter:card" content="summary_large_image">
  <meta name="twitter:title" content="${escapeHtml(parts.docTitle)}">
  <meta name="twitter:description" content="${escapeHtml(parts.description)}">
  <meta name="twitter:image" content="${escapeHtml(parts.ogImageUrl)}">

  ${jsonLdTag(parts.jsonLdScript)}
</head>
<body>
  <main>
    <article>
      ${parts.noSnippet ? "<section data-nosnippet>" : ""}
      <header>
        <h1>${escapeHtml(parts.docTitle)}</h1>
        <p><time datetime="${escapeHtml(parts.datePublished)}">${escapeHtml(parts.datePublished)}</time></p>
      </header>
      ${parts.htmlContent}
      ${parts.noSnippet ? "</section>" : ""}
    </article>
  </main>
</body>
</html>`;
}

/**
 * Render a complete prerender HTML document from config + a MarkdownDoc.
 *
 * Trusted generated-HTML boundary of the public renderer:
 * - `doc.htmlContent` is inserted as already-generated HTML and is not escaped
 *   or sanitized a second time. Blanket sanitization would alter generated
 *   semantics (including preformatted code and inline markup).
 * - The built-in Markdown loader produces that HTML with markdown-it
 *   `{ html: false }`, so Markdown source cannot inject raw HTML tags.
 * - Callers who construct `MarkdownDoc` themselves must supply `htmlContent`
 *   from that pipeline or an equivalent generated-HTML source. Raw user HTML
 *   is outside this contract.
 * - JSON-LD is generated from structured metadata (title, dates, URLs, schema
 *   type), not from `htmlContent`, and is serialized for HTML script context.
 * - Attribute text (title, description, URLs, robots) is HTML-escaped.
 */
export function renderPageHtml(cfg: RenderShieldConfig, doc: MarkdownDoc): string {
  const canonicalUrl = joinUrl(cfg.site.canonicalBase, doc.routePath);
  const ogImageUrl = doc.coverImage.startsWith("http")
    ? doc.coverImage
    : joinUrl(cfg.site.canonicalBase, doc.coverImage);

  const title = `${doc.title} - ${cfg.site.siteName}`;
  const description = doc.excerpt;
  const schemaType = resolveSchemaType(cfg, doc);
  const ogType = schemaType === "WebPage" ? "website" : "article";
  const jsonLd = buildJsonLd(schemaType, cfg, doc, canonicalUrl, ogImageUrl);

  const parts: PageParts = {
    title,
    description,
    robots: doc.robots,
    canonicalUrl,
    ogType,
    docTitle: doc.title,
    ogImageUrl,
    jsonLdScript: serializeJsonLdForHtmlScript(jsonLd),
    noSnippet: Boolean(doc.noSnippet),
    datePublished: doc.datePublished,
    htmlContent: doc.htmlContent,
  };

  return cfg.output.prettyHtml ? renderPrettyPageHtml(parts) : renderCompactPageHtml(parts);
}
