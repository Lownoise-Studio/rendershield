import path from "node:path";
import fg from "fast-glob";
import fs from "fs-extra";
import MarkdownIt from "markdown-it";
import type { MarkdownDoc } from "../types.js";
import { renderShieldError } from "../errors.js";
import { parseYamlFrontmatter } from "./parseYamlFrontmatter.js";
import { sha256Utf8 } from "./sha256.js";
import {
  validateContentRoutePath,
  validateRouteSlug,
} from "./routePathSafety.js";

// Generated-HTML boundary: html:false so Markdown cannot inject raw HTML tags.
// renderPageHtml inserts this output as trusted generated markup (not re-sanitized).
const md = new MarkdownIt({ html: false, linkify: true, typographer: true });

const REQUIRED_FIELDS = "title, excerpt, datePublished, coverImage, slug";

/** Internal parse result: public MarkdownDoc plus provenance of the exact source read. */
export type ParsedMarkdownWithProvenance = {
  doc: MarkdownDoc;
  /** SHA-256 of the exact UTF-8 source string used for parsing (including any BOM). */
  sourceSha256: string;
};

function requireString(value: unknown, field: string, file: string): string {
  if (typeof value !== "string" || value.trim().length === 0) {
    throw renderShieldError(
      "CONTENT_INVALID",
      `Missing required frontmatter field "${field}" in ${file}. Required fields: ${REQUIRED_FIELDS}`
    );
  }
  return value.trim();
}

function normalizeDate(value: unknown, file: string): string {
  if (typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return value;
  }
  if (value instanceof Date) {
    return value.toISOString().slice(0, 10);
  }
  throw renderShieldError(
    "CONTENT_INVALID",
    `Invalid datePublished in ${file}. Use format YYYY-MM-DD.`
  );
}

/** Discover Markdown source files for a collection glob under baseDir. */
export async function discoverCollectionFiles(
  baseDirAbs: string,
  pattern: string
): Promise<string[]> {
  // Disable extglob so collection patterns cannot exercise picomatch extglob ReDoS paths.
  // Documented globs (e.g. blog/**/*.md) do not need extglob or brace expansion.
  return fg(pattern, {
    cwd: baseDirAbs,
    onlyFiles: true,
    extglob: false,
    braceExpansion: false,
  });
}

/** Build routePath from collection routeBase and document slug. */
export function buildRoutePath(routeBase: string, slug: string): string {
  const base = routeBase.endsWith("/") ? routeBase.slice(0, -1) : routeBase;
  return `${base}/${slug}`;
}

/**
 * Parse Markdown from an already-read UTF-8 source string.
 * Callers that need provenance must hash `raw` from the same string instance
 * used here (see parseMarkdownFileWithProvenance).
 */
export function parseMarkdownFromRaw(
  raw: string,
  absPath: string,
  collection: string,
  routeBase: string
): MarkdownDoc {
  const parsed = parseYamlFrontmatter(raw, absPath);

  const title = requireString(parsed.data.title, "title", absPath);
  const excerpt = requireString(parsed.data.excerpt, "excerpt", absPath);

  const datePublishedRaw = parsed.data.datePublished;
  if (datePublishedRaw === undefined || datePublishedRaw === null) {
    throw renderShieldError(
      "CONTENT_INVALID",
      `Missing required frontmatter field "datePublished" in ${absPath}. Required fields: ${REQUIRED_FIELDS}`
    );
  }
  const datePublished = normalizeDate(datePublishedRaw, absPath);

  const coverImage = requireString(parsed.data.coverImage, "coverImage", absPath);
  const slug = validateRouteSlug(
    requireString(parsed.data.slug, "slug", absPath),
    absPath
  );
  const routePath = validateContentRoutePath(
    buildRoutePath(routeBase, slug),
    `routePath for ${absPath}`
  );
  const robots = parsed.data.robots;
  if (robots !== undefined && (typeof robots !== "string" || !robots.trim())) {
    throw renderShieldError("CONTENT_INVALID", `robots in ${absPath} must be a non-empty string`);
  }
  const noSnippet = parsed.data.noSnippet;
  if (noSnippet !== undefined && typeof noSnippet !== "boolean") {
    throw renderShieldError("CONTENT_INVALID", `noSnippet in ${absPath} must be a boolean`);
  }
  const htmlContent = md.render(parsed.content);

  return {
    sourcePath: absPath,
    collection,
    routePath,
    title,
    excerpt,
    datePublished,
    coverImage,
    slug,
    robots: typeof robots === "string" ? robots.trim() : undefined,
    noSnippet,
    htmlContent,
  };
}

/**
 * Read once, hash the exact UTF-8 bytes used for parsing, then parse.
 * Internal provenance seam for deterministic build manifests.
 */
export async function parseMarkdownFileWithProvenance(
  absPath: string,
  collection: string,
  routeBase: string
): Promise<ParsedMarkdownWithProvenance> {
  const raw = await fs.readFile(absPath, "utf8");
  const sourceSha256 = sha256Utf8(raw);
  const doc = parseMarkdownFromRaw(raw, absPath, collection, routeBase);
  return { doc, sourceSha256 };
}

/** Parse one Markdown file: frontmatter validation, route construction, HTML rendering. */
export async function parseMarkdownFile(
  absPath: string,
  collection: string,
  routeBase: string
): Promise<MarkdownDoc> {
  return (await parseMarkdownFileWithProvenance(absPath, collection, routeBase))
    .doc;
}
