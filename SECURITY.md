# Security Policy

## Supported versions

| Version | Supported |
| ------- | --------- |
| 1.3.x   | Yes       |
| 1.2.x   | Yes       |
| < 1.2   | No        |

## Reporting a vulnerability

Please **do not** open a public GitHub issue for security vulnerabilities.

Email security reports to the maintainers via the contact listed on the [GitHub repository](https://github.com/Lownoise-Studio/rendershield). Include:

- A description of the issue and potential impact
- Steps to reproduce
- Affected versions
- Any suggested fix, if you have one

We aim to acknowledge reports within **5 business days** and will coordinate disclosure and a fix before publishing details.

## Scope notes

RenderShield generates static HTML and an optional Cloudflare Worker template. Deployment, DNS, TLS, and Worker binding configuration are the operator's responsibility. Security issues in generated Worker routing logic or path-safety checks in the build command are in scope for this project.

## Content and configuration boundaries

- Markdown frontmatter is **data-only YAML**. Plain `---` openers are preferred; `---yaml` and `---yml` are also accepted. Executable or alternate tags such as `---js`, `---javascript`, and `---json` are rejected. RenderShield does not execute JavaScript frontmatter.
- Collection `pattern` values are developer-configured globs. RenderShield bounds pattern length, rejects control characters and extglob syntax, and disables fast-glob extglob/brace expansion for collection discovery.

## Generated HTML boundary

The public renderer (`renderPageHtml`) inserts `MarkdownDoc.htmlContent` as **generated HTML**. The built-in Markdown loader produces that HTML with markdown-it `html: false`, so Markdown source is not treated as raw HTML tags. Metadata attributes (title, description, URLs, robots) are HTML-escaped. JSON-LD is generated from structured metadata and serialized for HTML script context so values round-trip through HTML parsing and `JSON.parse`.

The renderer does **not** run a second HTML sanitizer over generated markup. Blanket sanitization would change semantic content such as preformatted code. Programmatic callers who construct `MarkdownDoc` themselves must supply `htmlContent` from that pipeline or an equivalent generated-HTML source; raw untrusted HTML is outside the contract.
