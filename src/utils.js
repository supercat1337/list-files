// @ts-check

import fs from 'node:fs';
import ignore from 'ignore';

/**
 * @param {*} e
 * @returns {Error}
 */
export function getError(e) {
    const err = e instanceof Error ? e : new Error(String(e));
    return err;
}

/**
 * @typedef {object} PreparedGitignore
 * @property {import('ignore').Ignore} filter - Exact matcher for post-filtering
 * @property {string[]} prunePatterns - Best-effort fast-glob patterns for pruning
 */

/**
 * Loads a .gitignore file and prepares it for use with fast-glob.
 *
 * Two mechanisms are returned:
 * - `filter`: the `ignore` instance, applied to every result for correctness.
 *   Handles negations, anchored patterns, and all other .gitignore semantics.
 * - `prunePatterns`: fast-glob ignore patterns that let the traversal skip
 *   excluded directories entirely. Best-effort: empty when the file contains
 *   negations, because fast-glob's ignore cannot express them safely.
 *
 * @param {string} gitignorePath - Absolute path to the .gitignore file
 * @returns {PreparedGitignore}
 */
export function prepareGitignore(gitignorePath) {
    const content = fs.readFileSync(gitignorePath, 'utf8');
    const filter = ignore().add(content);
    const prunePatterns = convertGitignoreToFg(content);
    return { filter, prunePatterns };
}

/**
 * Converts .gitignore content into fast-glob ignore patterns.
 *
 * Returns an empty list (disabling pruning) when:
 * - any negation (`!`) is present, or
 * - any pattern contains a `/`, because its anchoring cannot be safely
 *   translated without over-excluding paths that only share the leaf name.
 *
 * In both cases post-filtering via `ignore` still produces correct output;
 * only the pruning optimization is lost.
 *
 * @param {string} content - Raw .gitignore contents
 * @returns {string[]}
 */
function convertGitignoreToFg(content) {
    const lines = content.split(/\r?\n/);

    const hasNegation = lines.some(raw => {
        const line = raw.trim();
        return line && !line.startsWith('#') && line.startsWith('!');
    });
    if (hasNegation) {return [];}

    /** @type {string[]} */
    const patterns = [];

    for (const raw of lines) {
        let line = raw.trim();
        if (!line || line.startsWith('#')) {continue;}

        // Anchored patterns (leading /) are relative to the .gitignore dir.
        const anchored = line.startsWith('/');
        if (anchored) {line = line.slice(1);}

        // Directory-only patterns (trailing /).
        const isDir = line.endsWith('/');
        if (isDir) {line = line.slice(0, -1);}

        // Skip patterns with embedded separators: their anchoring cannot be
        // expressed in fast-glob's cwd-relative ignore without over-excluding.
        if (line.includes('/')) {continue;}

        const prefix = anchored ? '' : '**/';

        if (isDir) {
            patterns.push(prefix + line);
            patterns.push(prefix + line + '/**');
        } else if (/[*?[\]]/.test(line)) {
            // Glob; may match a directory, so also prune its contents.
            patterns.push(prefix + line);
            patterns.push(prefix + line + '/**');
        } else {
            // Plain name; may be a file or a directory.
            patterns.push(prefix + line);
            patterns.push(prefix + line + '/**');
        }
    }

    return patterns;
}
