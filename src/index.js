#!/usr/bin/env node
// @ts-check

import fg from 'fast-glob';
import fs from 'node:fs';
import path from 'node:path';
import minimist from 'minimist';
import { getError, prepareGitignore } from './utils.js';
import { loadConfig } from './config.js';

/**
 * Displays the help message.
 */
function showHelp() {
    console.log(`
Usage: list-files [options] [directory]

List all files recursively inside the specified directory (or current directory if omitted).
Paths are printed relative to the current working directory by default.

Arguments:
  directory                Target directory to scan (default: current directory)

Options:
  -i, --include <pattern>  Include files matching a glob pattern (repeatable, default: "**/*")
  -e, --exclude <pattern>  Exclude files/directories by glob pattern (repeatable)
      --gitignore          Respect .gitignore from the target directory (or nearest parent)
  -a, --absolute           Print absolute file paths
      --relative-to <dir>  Base directory for relative paths (default: cwd)
  -o, --output <file>      Write output to a file instead of stdout
  -c, --config <file>      Load options from a TOML config file
  -h, --help               Show this help message

Boolean flags accept --no-<flag> to override values enabled in a config file.

Glob pattern examples:
  "*.js"                   .js files in the root of the scanned directory
  "**/*.test.js"           .test.js files in any subdirectory
  "src/**/*.ts"            .ts files inside src/
  "node_modules/**"        Entire node_modules folder
  "**/temp/*"              Files inside any 'temp' folder

Config file example (list-files.toml):
  include = ["**/*.js", "**/*.ts"]
  exclude = ["**/node_modules", "**/.git"]
  gitignore = true
  relative_to = "."

Examples:
  list-files
  list-files ./src
  list-files -i "**/*.js" -e "**/*.test.js"
  list-files --gitignore --relative-to .
  list-files -c list-files.toml
  list-files -c list-files.toml --no-gitignore
  list-files --gitignore -o files.txt
`);
}

/**
 * Writes output lines to a file or console.
 * @param {string[]} lines
 * @param {string | undefined} outputFilePath
 * @returns {Promise<void>}
 */
async function writeOutput(lines, outputFilePath) {
    const content = lines.join('\n') + (lines.length ? '\n' : '');
    if (outputFilePath) {
        try {
            await fs.promises.writeFile(outputFilePath, content, 'utf8');
        } catch (e) {
            const error = getError(e);
            console.error(`Error writing to file "${outputFilePath}":`, error.message);
            process.exit(1);
        }
    } else {
        for (const line of lines) {
            console.log(line);
        }
    }
}

/**
 * Finds the nearest .gitignore at or above `startDir`.
 * @param {string} startDir
 * @returns {string | null}
 */
function findGitignore(startDir) {
    let current = path.resolve(startDir);
    for (;;) {
        const candidate = path.join(current, '.gitignore');
        if (fs.existsSync(candidate)) {
            return candidate;
        }
        const parent = path.dirname(current);
        if (parent === current) {
            return null;
        }
        current = parent;
    }
}

/**
 * @param {unknown} value
 * @returns {string[]}
 */
function normalizePatterns(value) {
    const arr = Array.isArray(value) ? value : [value];
    return arr.filter(
        /**
         * @param p
         * @returns {p is string}
         */ p => typeof p === 'string' && p.length > 0
    );
}

/**
 * Resolves a boolean CLI flag to a tri-state value.
 *
 * - `--no-<name>` / `--no-<short>` → false
 * - `--<name>` (or short alias) → true
 * - neither → undefined (fall through to config / default)
 *
 * Negation is checked against the raw argv because minimist resolves
 * `--no-X` against a later `-X value` depending on argument order.
 *
 * @param {string[]} argv
 * @param {Record<string, any>} args
 * @param {string} name - Long flag name
 * @param {string} [shortName] - Short alias, if any
 * @returns {boolean | undefined}
 */
function resolveBool(argv, args, name, shortName) {
    if (argv.includes(`--no-${name}`)) {
        return false;
    }
    if (shortName && argv.includes(`--no-${shortName}`)) {
        return false;
    }
    if (args[name] === true) {
        return true;
    }
    return undefined;
}

// --- Option validation -----------------------------------------------------
// minimist silently accepts unknown flags: a typo like a Cyrillic "-с"
// (U+0441) instead of "-c" makes the run fall back to defaults without any
// warning. The tables below mirror the minimist config in main() and are
// used to fail fast on unknown options.

const LONG_BOOLEAN_FLAGS = new Set(['absolute', 'help', 'gitignore']);
const LONG_VALUE_FLAGS = new Set(['include', 'exclude', 'output', 'relative-to', 'config']);
const SHORT_BOOLEAN_FLAGS = new Set(['a', 'h']);
const SHORT_VALUE_FLAGS = new Set(['i', 'e', 'o', 'c']);
const NEGATABLE_FLAGS = new Set(['absolute', 'gitignore', 'a']);

/** Cyrillic letters that look like Latin ones. */
const HOMOGLYPHS = new Map([
    ['а', 'a'],
    ['е', 'e'],
    ['к', 'k'],
    ['м', 'm'],
    ['н', 'h'],
    ['о', 'o'],
    ['р', 'p'],
    ['с', 'c'],
    ['т', 't'],
    ['у', 'y'],
    ['х', 'x'],
    ['і', 'i'],
    ['ј', 'j'],
    ['ѕ', 's'],
]);

/**
 * @param {string} value
 * @returns {string}
 */
function foldHomoglyphs(value) {
    let result = '';
    for (const ch of value) {
        result += HOMOGLYPHS.get(ch) ?? ch;
    }
    return result;
}

/**
 * @param {string | undefined} token
 * @returns {boolean}
 */
function isValueToken(token) {
    return token !== undefined && !token.startsWith('-');
}

/**
 * @param {string} token
 * @param {string} name
 * @param {'long' | 'short'} kind
 * @returns {string}
 */
function unknownOptionError(token, name, kind) {
    const folded = foldHomoglyphs(name);
    const knownFolded =
        kind === 'long'
            ? LONG_BOOLEAN_FLAGS.has(folded) ||
              LONG_VALUE_FLAGS.has(folded) ||
              (folded.startsWith('no-') && NEGATABLE_FLAGS.has(folded.slice(3)))
            : SHORT_BOOLEAN_FLAGS.has(folded) || SHORT_VALUE_FLAGS.has(folded);

    let message = `Error: unknown option "${token}"`;
    if (folded !== name && knownFolded) {
        const suggestion = kind === 'long' ? `--${folded}` : `-${folded}`;
        message += ` — did you mean "${suggestion}"? (the flag contains non-ASCII lookalike characters)`;
    }
    return `${message}\nRun "list-files --help" to see the available options.`;
}

/**
 * @param {string[]} argv
 * @returns {string | null}
 */
function validateArgv(argv) {
    for (let i = 0; i < argv.length; i++) {
        const token = argv[i];

        // Everything after "--" is positional.
        if (token === '--') {
            return null;
        }

        const isLong = token.startsWith('--');
        const isShort = !isLong && token.startsWith('-') && token.length > 1;
        if (!isLong && !isShort) {
            continue;
        }

        const body = isLong ? token.slice(2) : token.slice(1);
        const eqIndex = body.indexOf('=');
        const name = eqIndex === -1 ? body : body.slice(0, eqIndex);

        if (isLong) {
            if (LONG_BOOLEAN_FLAGS.has(name)) {
                continue;
            }
            if (LONG_VALUE_FLAGS.has(name)) {
                if (eqIndex === -1 && isValueToken(argv[i + 1])) {
                    i++;
                }
                continue;
            }
            if (name.startsWith('no-') && NEGATABLE_FLAGS.has(name.slice(3))) {
                continue;
            }
            return unknownOptionError(token, name, 'long');
        }

        if (SHORT_BOOLEAN_FLAGS.has(name)) {
            continue;
        }
        if (SHORT_VALUE_FLAGS.has(name)) {
            if (eqIndex === -1 && isValueToken(argv[i + 1])) {
                i++;
            }
            continue;
        }

        // Combined short flags, e.g. "-ah" or "-ai value".
        if (eqIndex === -1 && name.length > 1) {
            const chars = [...name];
            const head = chars.slice(0, -1);
            const last = chars[chars.length - 1];
            if (
                head.every(ch => SHORT_BOOLEAN_FLAGS.has(ch)) &&
                (SHORT_BOOLEAN_FLAGS.has(last) || SHORT_VALUE_FLAGS.has(last))
            ) {
                if (SHORT_VALUE_FLAGS.has(last) && isValueToken(argv[i + 1])) {
                    i++;
                }
                continue;
            }
        }

        return unknownOptionError(token, name, 'short');
    }
    return null;
}

/**
 * Merges CLI options with a loaded config file.
 *
 * - `include`: CLI replaces the config list if at least one -i was passed;
 *   otherwise the config value; otherwise `["** /*"]`.
 * - `exclude`: always merged (config first, CLI appended, deduplicated).
 * - Booleans: CLI wins when explicitly set (including `--no-<flag>`);
 *   otherwise config value; otherwise `false`.
 * - String options: CLI wins when set; otherwise config value.
 *
 * @param {{
 *   argv: string[],
 *   args: Record<string, any>,
 *   config: import('./config.js').ConfigFile | null,
 * }} input
 */
function mergeOptions({ argv, args, config }) {
    const cliInclude = normalizePatterns(args.include);
    const configInclude = config?.include ?? [];

    /** @type {string[]} */
    let include;
    if (cliInclude.length > 0) {
        include = cliInclude;
    } else if (configInclude.length > 0) {
        include = configInclude;
    } else {
        include = ['**/*'];
    }

    const exclude = [...new Set([...(config?.exclude ?? []), ...normalizePatterns(args.exclude)])];

    const gitignore = resolveBool(argv, args, 'gitignore') ?? config?.gitignore ?? false;
    const absolute = resolveBool(argv, args, 'absolute', 'a') ?? config?.absolute ?? false;

    /** @type {string | undefined} */
    let output;
    if (typeof args.output === 'string' && args.output.length > 0) {
        output = args.output;
    } else if (config?.output) {
        output = config.output;
    }

    /** @type {string | undefined} */
    let relativeTo;
    if (typeof args['relative-to'] === 'string' && args['relative-to'].length > 0) {
        relativeTo = args['relative-to'];
    } else if (config?.relative_to) {
        relativeTo = config.relative_to;
    }

    return { include, exclude, gitignore, absolute, output, relativeTo };
}

/**
 * Main entry point.
 * @returns {Promise<void>}
 */
async function main() {
    const rawArgv = process.argv.slice(2);
    const argvError = validateArgv(rawArgv);
    if (argvError) {
        console.error(argvError);
        process.exit(1);
    }
    const args = minimist(rawArgv, {
        boolean: ['absolute', 'help', 'gitignore', 'a', 'h'],
        alias: {
            a: 'absolute',
            i: 'include',
            e: 'exclude',
            h: 'help',
            o: 'output',
            c: 'config',
        },
        string: ['output', 'relative-to', 'config'],
        default: { include: [], exclude: [] },
    });

    if (args.help) {
        showHelp();
        process.exit(0);
    }

    // --config: require a non-empty path when the flag is present
    /** @type {import('./config.js').ConfigFile | null} */
    let config = null;
    if (args.config !== undefined) {
        if (typeof args.config !== 'string' || args.config.length === 0) {
            console.error('Error: --config requires a file path');
            process.exit(1);
        }
        try {
            config = loadConfig(args.config);
        } catch (e) {
            const error = getError(e);
            console.error(`Error: ${error.message}`);
            process.exit(1);
        }
    }

    // --output: require a non-empty path when the flag is present
    if (
        args.output !== undefined &&
        (typeof args.output !== 'string' || args.output.length === 0)
    ) {
        console.error('Error: --output requires a file path');
        process.exit(1);
    }

    // --relative-to: require a non-empty path when the flag is present
    if (
        args['relative-to'] !== undefined &&
        (typeof args['relative-to'] !== 'string' || args['relative-to'].length === 0)
    ) {
        console.error('Error: --relative-to requires a directory path');
        process.exit(1);
    }

    const merged = mergeOptions({ argv: rawArgv, args, config });

    const targetDir = args._[0] || '.';

    // Validate target directory
    let dirAbsolute;
    try {
        dirAbsolute = path.resolve(targetDir);
        if (!fs.statSync(dirAbsolute).isDirectory()) {
            console.error(`Error: "${targetDir}" is not a directory`);
            process.exit(1);
        }
    } catch (e) {
        const error = getError(e);
        console.error(`Error accessing directory "${targetDir}":`, error.message);
        process.exit(1);
    }

    const relativeToBase = merged.relativeTo ? path.resolve(merged.relativeTo) : process.cwd();

    // Prepare .gitignore
    /** @type {import('ignore').Ignore | null} */
    let gitignoreFilter = null;
    /** @type {string[]} */
    let gitignorePrunePatterns = [];
    let gitignoreBase = '';

    if (merged.gitignore) {
        const gitignorePath = findGitignore(dirAbsolute);
        if (!gitignorePath) {
            console.error(`Error: no .gitignore found in "${dirAbsolute}" or any parent directory`);
            process.exit(1);
        }
        gitignoreBase = path.dirname(gitignorePath);
        const relativePrefix = path.relative(gitignoreBase, dirAbsolute);
        if (relativePrefix.startsWith('..')) {
            console.error(`Error: target directory is outside the scope of ${gitignorePath}`);
            process.exit(1);
        }
        try {
            const prepared = prepareGitignore(gitignorePath);
            gitignoreFilter = prepared.filter;
            if (relativePrefix === '') {
                gitignorePrunePatterns = prepared.prunePatterns;
            }
        } catch (e) {
            const error = getError(e);
            console.error(`Error: failed to load ${gitignorePath}: ${error.message}`);
            process.exit(1);
        }
    }

    const combinedIgnore = [...merged.exclude, ...gitignorePrunePatterns];

    try {
        const relativeFilePaths = await fg(merged.include, {
            cwd: dirAbsolute,
            ignore: combinedIgnore,
            onlyFiles: true,
            absolute: false,
            followSymbolicLinks: false,
            dot: true,
        });

        /** @type {string[]} */
        let filtered = relativeFilePaths;
        if (gitignoreFilter) {
            const ig = gitignoreFilter;
            const prefix = path.relative(gitignoreBase, dirAbsolute).replace(/\\/g, '/');
            filtered = relativeFilePaths.filter(relPath => {
                const checkPath = prefix ? `${prefix}/${relPath}` : relPath;
                return !ig.ignores(checkPath);
            });
        }

        const outputLines = [];
        for (const relPath of filtered) {
            const absolutePath = path.join(dirAbsolute, relPath);
            const outputPath = merged.absolute
                ? absolutePath
                : path.relative(relativeToBase, absolutePath);
            outputLines.push(outputPath.replace(/\\/g, '/'));
        }

        await writeOutput(outputLines, merged.output);
    } catch (e) {
        const error = getError(e);
        console.error('Error while scanning files:', error.message);
        process.exit(1);
    }
}

main().catch(error => {
    console.error('Unhandled error:', error);
    process.exit(1);
});
