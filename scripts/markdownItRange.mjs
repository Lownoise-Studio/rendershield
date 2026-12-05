/**
 * Declared markdown-it range and matching for ^14.3.3 (npm caret).
 *
 * Consumers do not receive this repository's lockfile, so assertions must
 * follow the published range: stable 14.x releases >=14.3.3 and <15.0.0.
 * Prereleases are excluded (npm does not include them in this caret).
 */
export const MARKDOWN_IT_RANGE = "^14.3.3";

const STRICT_SEMVER =
  /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?(?:\+([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?$/;

/**
 * @param {unknown} version
 * @returns {boolean}
 */
export function satisfiesMarkdownItCaret(version) {
  if (typeof version !== "string" || version.length === 0) return false;
  const match = STRICT_SEMVER.exec(version);
  if (!match) return false;
  const prerelease = match[4];
  if (prerelease) return false;
  const major = Number(match[1]);
  const minor = Number(match[2]);
  const patch = Number(match[3]);
  if (major !== 14) return false;
  if (minor > 3) return true;
  if (minor < 3) return false;
  return patch >= 3;
}
