import { describe, it, expect } from "vitest";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { renderPageHtml } from "../dist/core/renderHtml.js";
import { loadConfig } from "../dist/core/loadConfig.js";
import { loadAllMarkdownDocs } from "../dist/core/loadMarkdown.js";
import { parseMarkdownFromRaw } from "../dist/core/markdownContent.js";
import { checkPrerenderContract } from "../dist/core/validateOutput.js";
import type { MarkdownDoc, RenderShieldConfig } from "../dist/types.js";
import {
  parsedJsonLdFromHtml,
  jsonLdScriptTextsFromHtml,
  elementTextsFromHtml,
  metaContentFromHtml,
  scriptCountFromHtml,
} from "./helpers/parsedHtml.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const RENDER_FIXTURE_DIR = path.join(__dirname, "fixtures", "render-html");

const baseConfig: RenderShieldConfig = {
  version: 1,
  site: {
    canonicalBase: "https://example.com",
    siteName: "Example",
    defaultOgImage: "https://example.com/og.jpg",
    authorName: "Author",
  },
  content: {
    markdown: {
      baseDir: "content",
      collections: [
        {
          name: "blog",
          pattern: "blog/**/*.md",
          routeBase: "/blog",
          schemaType: "Article",
        },
        {
          name: "pages",
          pattern: "pages/**/*.md",
          routeBase: "/pages",
          schemaType: "WebPage",
        },
      ],
    },
  },
  output: { outDir: "dist-prerender", prettyHtml: true },
  sitemap: { enabled: false, path: "/sitemap.xml" },
  robots: { enabled: false, path: "/robots.txt" },
  worker: {
    enabled: false,
    spaOrigin: "",
    rewriteRouteBases: [],
    botUserAgentPatterns: [],
    debugHeaders: false,
  },
};

const baseDoc: MarkdownDoc = {
  sourcePath: "/tmp/content/blog/post.md",
  collection: "blog",
  routePath: "/blog/post",
  title: "Post Title",
  excerpt: "Post excerpt",
  datePublished: "2024-01-15",
  coverImage: "/images/post.jpg",
  slug: "post",
  htmlContent: "<p>Body</p>",
};

/** HTML script-end sequence with a caller-supplied suffix; not an executable payload. */
function scriptEndSequence(suffix: string): string {
  return `<${"/script"}${suffix}`;
}

function withPretty(prettyHtml: boolean): RenderShieldConfig {
  return { ...baseConfig, output: { ...baseConfig.output, prettyHtml } };
}

function articleDoc(overrides: Partial<MarkdownDoc> = {}): MarkdownDoc {
  return { ...baseDoc, ...overrides };
}

function jsonLdRecord(html: string): Record<string, unknown> {
  const graphs = parsedJsonLdFromHtml(html);
  expect(graphs).toHaveLength(1);
  expect(graphs[0]).toBeTypeOf("object");
  return graphs[0] as Record<string, unknown>;
}

describe("renderPageHtml schemaType", () => {
  it("emits Article JSON-LD for blog collections", () => {
    const html = renderPageHtml(baseConfig, baseDoc);
    expect(html).toContain('"@type":"Article"');
    expect(html).toContain('"headline":"Post Title"');
    expect(html).toContain('property="og:type" content="article"');
  });

  it("emits WebPage JSON-LD and og:type website for page collections", () => {
    const doc: MarkdownDoc = {
      ...baseDoc,
      collection: "pages",
      routePath: "/pages/about",
      slug: "about",
    };
    const html = renderPageHtml(baseConfig, doc);
    expect(html).toContain('"@type":"WebPage"');
    expect(html).toContain('"name":"Post Title"');
    expect(html).not.toContain('"headline"');
    expect(html).toContain('property="og:type" content="website"');
  });

  it("emits BlogPosting when configured on the collection", () => {
    const cfg: RenderShieldConfig = {
      ...baseConfig,
      content: {
        markdown: {
          baseDir: "content",
          collections: [
            {
              name: "blog",
              pattern: "blog/**/*.md",
              routeBase: "/blog",
              schemaType: "BlogPosting",
            },
          ],
        },
      },
    };
    const html = renderPageHtml(cfg, baseDoc);
    expect(html).toContain('"@type":"BlogPosting"');
    expect(html).toContain('"headline":"Post Title"');
    const jsonLd = jsonLdRecord(html);
    expect(jsonLd["@type"]).toBe("BlogPosting");
    expect(jsonLd.headline).toBe("Post Title");
  });
});

describe("renderPageHtml JSON-LD HTML script context", () => {
  const modes = [true, false] as const;

  it.each(modes)(
    "round-trips HTML-sensitive characters in JSON values (prettyHtml=%s)",
    (prettyHtml) => {
      const title = "When A < B & C > D holds";
      const html = renderPageHtml(withPretty(prettyHtml), articleDoc({ title }));
      const jsonLd = jsonLdRecord(html);
      expect(jsonLd.headline).toBe(title);
      expect(scriptCountFromHtml(html)).toBe(1);

      const scriptText = jsonLdScriptTextsFromHtml(html)[0] ?? "";
      expect(scriptText.includes("<")).toBe(false);
      expect(scriptText.includes(">")).toBe(false);
      expect(scriptText.includes("&")).toBe(false);
      expect(scriptText).toContain("\\u003c");
      expect(scriptText).toContain("\\u003e");
      expect(scriptText).toContain("\\u0026");
    }
  );

  it.each(modes)(
    "keeps JSON parseable when a title includes an HTML script-end sequence (prettyHtml=%s)",
    (prettyHtml) => {
      const title = `Notes ${scriptEndSequence(" >")} and ${scriptEndSequence("/>")} here`;
      const html = renderPageHtml(withPretty(prettyHtml), articleDoc({ title }));
      expect(scriptCountFromHtml(html)).toBe(1);
      const jsonLd = jsonLdRecord(html);
      expect(jsonLd.headline).toBe(title);
      expect(elementTextsFromHtml(html, "h1")).toEqual([title]);
    }
  );

  it.each(modes)(
    "round-trips HTML comment delimiters in JSON values (prettyHtml=%s)",
    (prettyHtml) => {
      const title = "Notes <!-- marked --> here";
      const html = renderPageHtml(withPretty(prettyHtml), articleDoc({ title }));
      expect(jsonLdRecord(html).headline).toBe(title);
      const scriptText = jsonLdScriptTextsFromHtml(html)[0] ?? "";
      expect(scriptText.includes("<!--")).toBe(false);
    }
  );
});

describe("renderPageHtml pretty vs compact content preservation", () => {
  it("preserves JSON string spaces, NBSP, and Unicode in both modes", () => {
    const title = `Hello  World\u00a0Café 日本語 🛡️`;
    const excerpt = "Line one  still  spaced";
    const pretty = renderPageHtml(
      withPretty(true),
      articleDoc({ title, excerpt })
    );
    const compact = renderPageHtml(
      withPretty(false),
      articleDoc({ title, excerpt })
    );

    const prettyLd = jsonLdRecord(pretty);
    const compactLd = jsonLdRecord(compact);
    expect(prettyLd).toEqual(compactLd);
    expect(prettyLd.headline).toBe(title);
    expect(compactLd.headline).toBe(title);

    expect(metaContentFromHtml(pretty, "description")).toEqual([excerpt]);
    expect(metaContentFromHtml(compact, "description")).toEqual([excerpt]);
    expect(elementTextsFromHtml(pretty, "h1")).toEqual([title]);
    expect(elementTextsFromHtml(compact, "h1")).toEqual([title]);
  });

  it("preserves U+2028 / U+2029 JSON values in both modes", () => {
    const title = "Hello\u2028World\u2029End";
    for (const prettyHtml of [true, false]) {
      const html = renderPageHtml(withPretty(prettyHtml), articleDoc({ title }));
      expect(jsonLdRecord(html).headline).toBe(title);
    }
  });

  it("preserves preformatted code whitespace in both modes", () => {
    const code = "function foo() {\n  return 1;\n}\n";
    const htmlContent = `<p>Intro</p>\n<pre><code>${code}</code></pre>`;
    const pretty = renderPageHtml(withPretty(true), articleDoc({ htmlContent }));
    const compact = renderPageHtml(withPretty(false), articleDoc({ htmlContent }));
    expect(elementTextsFromHtml(pretty, "pre")).toEqual([code]);
    expect(elementTextsFromHtml(compact, "pre")).toEqual([code]);
    expect(elementTextsFromHtml(compact, "pre")[0]).toContain("\n  return 1;\n");
  });

  it("is byte-deterministic for pretty and compact", () => {
    const doc = articleDoc({
      title: "Hello  World Café",
      htmlContent: "<p>Body</p>\n<pre><code>a  b\n  c</code></pre>",
    });
    for (const prettyHtml of [true, false]) {
      const cfg = withPretty(prettyHtml);
      expect(renderPageHtml(cfg, doc)).toBe(renderPageHtml(cfg, doc));
    }
  });

  it("preserves metadata, route, and search-control behavior in compact output", () => {
    const doc = articleDoc({
      robots: "noindex, nosnippet",
      noSnippet: true,
      routePath: "/blog/post",
    });
    const html = renderPageHtml(withPretty(false), doc);
    expect(metaContentFromHtml(html, "robots")).toEqual(["noindex, nosnippet"]);
    expect(html).toContain("data-nosnippet");
    expect(html).toContain('rel="canonical" href="https://example.com/blog/post"');
    expect(html).toContain('property="og:type" content="article"');
    const jsonLd = jsonLdRecord(html);
    expect(jsonLd.mainEntityOfPage).toBe("https://example.com/blog/post");
  });
});

describe("renderPageHtml Markdown loader pipeline", () => {
  it("loads the isolated fixture and preserves code, Unicode, and JSON-LD in both output modes", async () => {
    const prettyCfg = await loadConfig(RENDER_FIXTURE_DIR);
    const docs = await loadAllMarkdownDocs(prettyCfg, RENDER_FIXTURE_DIR);
    expect(docs).toHaveLength(1);
    const doc = docs[0];
    expect(doc.title).toBe("Hello  World Café");
    expect(doc.htmlContent).toContain("<pre>");
    expect(doc.htmlContent).toContain("function foo()");
    expect(doc.htmlContent).not.toMatch(/<script[\s>]/i);

    const compactCfg: RenderShieldConfig = {
      ...prettyCfg,
      output: { ...prettyCfg.output, prettyHtml: false },
    };
    const pretty = renderPageHtml(prettyCfg, doc);
    const compact = renderPageHtml(compactCfg, doc);

    expect(jsonLdRecord(pretty)).toEqual(jsonLdRecord(compact));
    expect(jsonLdRecord(pretty).headline).toBe("Hello  World Café");
    expect(elementTextsFromHtml(pretty, "pre")[0]).toMatch(/function foo\(\) \{\n {2}return 1;\n\}/);
    expect(elementTextsFromHtml(compact, "pre")[0]).toBe(elementTextsFromHtml(pretty, "pre")[0]);
    expect(pretty).toContain("日本語");
    expect(compact).toContain("日本語");
    expect(pretty).toContain("🛡️");
    expect(compact).toContain("🛡️");

    const longBody = `${doc.htmlContent}<p>${"word ".repeat(25)}</p>`;
    const contractDoc = { ...doc, htmlContent: longBody };
    expect(
      checkPrerenderContract(renderPageHtml(prettyCfg, contractDoc), {
        routePath: doc.routePath,
      }).ok
    ).toBe(true);
    expect(
      checkPrerenderContract(renderPageHtml(compactCfg, contractDoc), {
        routePath: doc.routePath,
      }).ok
    ).toBe(true);
  });

  it("treats Markdown HTML as generated text, not raw tags, then preserves semantics", () => {
    const raw = `---
title: Generated HTML boundary
excerpt: Description for the generated HTML boundary regression.
datePublished: 2024-01-15
coverImage: /images/post.jpg
slug: generated-html-boundary
---

Hello **reader**.
<script>not-raw()</script>
`;
    const doc = parseMarkdownFromRaw(raw, "boundary.md", "blog", "/blog");
    expect(doc.htmlContent).toContain("<strong>reader</strong>");
    expect(doc.htmlContent).not.toContain("<script>");
    expect(doc.htmlContent).toContain("&lt;script&gt;");

    const html = renderPageHtml(baseConfig, doc);
    expect(html).toContain("<strong>reader</strong>");
    expect(html).toContain("&lt;script&gt;");
    expect(scriptCountFromHtml(html)).toBe(1);
    expect(jsonLdRecord(html).headline).toBe("Generated HTML boundary");
  });
});

