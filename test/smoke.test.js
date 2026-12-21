// @ts-check

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const CLI = path.join(HERE, '..', 'src', 'index.js');

/** @type {string} */
let tmpDir;
/** @type {string} */
let fixtureDir;

before(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'list-files-smoke-'));
    fixtureDir = path.join(tmpDir, 'project');
    writeFixture(fixtureDir);
});

after(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
});

/**
 * Creates a small fixture tree that exercises every feature under test:
 * hidden files, node_modules, .gitignore semantics (plain name, glob),
 * test files, and config files that are only ever read explicitly.
 * @param {string} root
 */
function writeFixture(root) {
    /** @type {Record<string, string>} */
    const files = {
        '.gitignore': 'node_modules\n*.log\n',
        '.env': 'SECRET=1\n',
        'README.md': '# fixture\n',
        'package.json': '{}\n',
        'build.log': 'noise\n',
        'src/index.js': 'export {};\n',
        'src/utils.js': 'export {};\n',
        'test/index.test.js': 'test();\n',
        'node_modules/foo/index.js': 'module.exports = {};\n',
        '.git/config': '[core]\n',
        'list-files.toml': 'include = ["**/*.js"]\nexclude = ["**/test/**"]\ngitignore = false\n',
        'list-files-git.toml': 'gitignore = true\n',
        'list-files-abs.toml': 'absolute = true\ninclude = ["src/**/*.js"]\n',
    };
    for (const [rel, content] of Object.entries(files)) {
        const abs = path.join(root, rel);
        fs.mkdirSync(path.dirname(abs), { recursive: true });
        fs.writeFileSync(abs, content);
    }
}

/**
 * Runs the CLI as a subprocess with the fixture directory as cwd.
 * @param {string[]} args
 * @returns {{ stdout: string, stderr: string, status: number | null }}
 */
function runCli(args) {
    const result = spawnSync(process.execPath, [CLI, ...args], {
        cwd: fixtureDir,
        encoding: 'utf8',
    });
    return {
        stdout: result.stdout,
        stderr: result.stderr,
        status: result.status,
    };
}

/**
 * @param {string} stdout
 * @returns {string[]}
 */
function lines(stdout) {
    return stdout.trim().split('\n').filter(Boolean).sort();
}

// ---------------------------------------------------------------------------
// Default behavior
// ---------------------------------------------------------------------------

test('default: lists all files including dotfiles and node_modules', () => {
    const { stdout, status } = runCli([]);
    assert.equal(status, 0);
    const out = lines(stdout);
    assert.ok(out.includes('.env'), 'dotfiles included');
    assert.ok(out.includes('README.md'));
    assert.ok(out.includes('src/index.js'));
    assert.ok(out.includes('node_modules/foo/index.js'));
    assert.ok(out.includes('build.log'));
});

test('default: no config is read without -c', () => {
    // The fixture contains list-files.toml; a default run must not apply it.
    // If it did, `test/` would be excluded and non-.js files would be hidden.
    const { stdout, status } = runCli([]);
    assert.equal(status, 0);
    const out = lines(stdout);
    assert.ok(out.includes('README.md'));
    assert.ok(out.includes('test/index.test.js'));
    assert.ok(out.includes('build.log'));
});

// ---------------------------------------------------------------------------
// Include / exclude filters
// ---------------------------------------------------------------------------

test('include: -i "**/*.js" returns only .js files', () => {
    const { stdout, status } = runCli(['-i', '**/*.js']);
    assert.equal(status, 0);
    assert.deepEqual(lines(stdout), [
        'node_modules/foo/index.js',
        'src/index.js',
        'src/utils.js',
        'test/index.test.js',
    ]);
});

test('exclude: -e "node_modules/**" hides node_modules', () => {
    const { stdout, status } = runCli(['-e', 'node_modules/**']);
    assert.equal(status, 0);
    const out = lines(stdout);
    assert.ok(!out.some(p => p.startsWith('node_modules/')), 'node_modules hidden');
    assert.ok(out.includes('src/index.js'));
});

// ---------------------------------------------------------------------------
// --gitignore
// ---------------------------------------------------------------------------

test('--gitignore applies .gitignore from the target directory', () => {
    const { stdout, status } = runCli(['--gitignore']);
    assert.equal(status, 0);
    const out = lines(stdout);
    assert.ok(!out.some(p => p.startsWith('node_modules/')), 'node_modules hidden');
    assert.ok(!out.includes('build.log'), '*.log hidden');
    assert.ok(out.includes('src/index.js'));
    assert.ok(out.includes('.env'), 'unrelated dotfiles remain');
});

// ---------------------------------------------------------------------------
// Path formatting
// ---------------------------------------------------------------------------

test('--relative-to produces paths relative to the given base', () => {
    const { stdout, status } = runCli(['--relative-to', 'src', '.']);
    assert.equal(status, 0);
    const out = lines(stdout);
    assert.ok(out.includes('index.js'));
    assert.ok(out.includes('utils.js'));
    assert.ok(out.includes('../README.md'));
});

test('--absolute prints absolute paths', () => {
    const { stdout, status } = runCli(['-a', '-i', 'src/**/*.js']);
    assert.equal(status, 0);
    const out = lines(stdout);
    const expected = path.join(fixtureDir, 'src', 'index.js').replace(/\\/g, '/');
    assert.ok(out.includes(expected));
});

// ---------------------------------------------------------------------------
// --output
// ---------------------------------------------------------------------------

test('--output writes to a file and prints nothing to stdout', () => {
    const outFile = path.join(tmpDir, 'out.txt');
    const { stdout, status } = runCli(['-i', 'src/**/*.js', '-o', outFile]);
    assert.equal(status, 0);
    assert.equal(stdout.trim(), '');
    const content = fs.readFileSync(outFile, 'utf8');
    assert.ok(content.includes('src/index.js'));
    assert.ok(content.includes('src/utils.js'));
});

// ---------------------------------------------------------------------------
// Config file
// ---------------------------------------------------------------------------

test('config: -c applies include and exclude', () => {
    const { stdout, status } = runCli(['-c', 'list-files.toml']);
    assert.equal(status, 0);
    assert.deepEqual(lines(stdout), ['node_modules/foo/index.js', 'src/index.js', 'src/utils.js']);
});

test('config: CLI --gitignore overrides gitignore=false in config', () => {
    const { stdout, status } = runCli(['-c', 'list-files.toml', '--gitignore']);
    assert.equal(status, 0);
    // Gitignore adds node_modules + *.log on top of the config's
    // include (only .js) and exclude (**/test/**).
    assert.deepEqual(lines(stdout), ['src/index.js', 'src/utils.js']);
});

test('config: --no-gitignore overrides gitignore=true in config', () => {
    const withGit = runCli(['-c', 'list-files-git.toml']);
    assert.equal(withGit.status, 0);
    assert.ok(
        !lines(withGit.stdout).some(p => p.startsWith('node_modules/')),
        'gitignore=true excludes node_modules'
    );

    const withoutGit = runCli(['-c', 'list-files-git.toml', '--no-gitignore']);
    assert.equal(withoutGit.status, 0);
    assert.ok(
        lines(withoutGit.stdout).some(p => p.startsWith('node_modules/')),
        '--no-gitignore restores node_modules'
    );
});

test('config: invalid values produce a clear error', () => {
    fs.writeFileSync(path.join(fixtureDir, 'bad.toml'), 'exclude = "not-an-array"\n');
    const { stderr, status } = runCli(['-c', 'bad.toml']);
    assert.equal(status, 1);
    assert.match(stderr, /"exclude" must be an array of strings/);
});

test('config: missing file produces a clear error', () => {
    const { stderr, status } = runCli(['-c', 'does-not-exist.toml']);
    assert.equal(status, 1);
    assert.match(stderr, /Config file not found/);
});

// ---------------------------------------------------------------------------
// Help
// ---------------------------------------------------------------------------

test('--help exits 0 and lists key options', () => {
    const { stdout, status } = runCli(['--help']);
    assert.equal(status, 0);
    assert.ok(stdout.includes('Usage: list-files'));
    assert.ok(stdout.includes('--include'));
    assert.ok(stdout.includes('--gitignore'));
    assert.ok(stdout.includes('--relative-to'));
    assert.ok(stdout.includes('--config'));
});

// ---------------------------------------------------------------------------
// Strict validation of empty values
// ---------------------------------------------------------------------------

test('--output without a value is rejected', () => {
    const { stderr, status } = runCli(['--output']);
    assert.equal(status, 1);
    assert.match(stderr, /Error: --output requires a file path/);
});

test('--relative-to without a value is rejected', () => {
    const { stderr, status } = runCli(['--relative-to']);
    assert.equal(status, 1);
    assert.match(stderr, /Error: --relative-to requires a directory path/);
});

test('--config without a value is rejected', () => {
    const { stderr, status } = runCli(['--config']);
    assert.equal(status, 1);
    assert.match(stderr, /Error: --config requires a file path/);
});

// ---------------------------------------------------------------------------
// --no-a: short negation alias
// ---------------------------------------------------------------------------

test('--no-a overrides absolute=true in config', () => {
    const withAbs = runCli(['-c', 'list-files-abs.toml']);
    assert.equal(withAbs.status, 0);
    const absOut = lines(withAbs.stdout);
    assert.ok(absOut.length > 0);
    assert.ok(
        absOut.every(p => path.isAbsolute(p)),
        'config absolute=true yields absolute paths'
    );

    const withoutAbs = runCli(['-c', 'list-files-abs.toml', '--no-a']);
    assert.equal(withoutAbs.status, 0);
    const relOut = lines(withoutAbs.stdout);
    assert.ok(relOut.length > 0);
    assert.ok(
        relOut.every(p => !path.isAbsolute(p)),
        '--no-a restores relative paths'
    );
});

// ---------------------------------------------------------------------------
// Unknown options
// ---------------------------------------------------------------------------

test('unknown option: Cyrillic "-с" is rejected with a suggestion', () => {
    // U+0441 CYRILLIC SMALL LETTER ES looks like Latin "c".
    const { stderr, status } = runCli(['-\u0441', 'list-files.toml']);
    assert.equal(status, 1);
    assert.match(stderr, /Error: unknown option "-\u0441"/);
    assert.match(stderr, /did you mean "-c"/);
    assert.match(stderr, /non-ASCII lookalike characters/);
});

test('unknown option: long flag with a Cyrillic lookalike is rejected', () => {
    // U+043E CYRILLIC SMALL LETTER O inside "--gitignore".
    const { stderr, status } = runCli(['--gitign\u043ere']);
    assert.equal(status, 1);
    assert.match(stderr, /Error: unknown option "--gitign\u043ere"/);
    assert.match(stderr, /did you mean "--gitignore"/);
});

test('unknown option: plain typo is rejected without a suggestion', () => {
    const { stderr, status } = runCli(['--gitignor']);
    assert.equal(status, 1);
    assert.match(stderr, /Error: unknown option "--gitignor"/);
    assert.doesNotMatch(stderr, /did you mean/);
    assert.match(stderr, /Run "list-files --help"/);
});

test('unknown option: unknown short flag is rejected', () => {
    const { stderr, status } = runCli(['-x']);
    assert.equal(status, 1);
    assert.match(stderr, /Error: unknown option "-x"/);
});

test('unknown option: unknown --no-<flag> is rejected', () => {
    const { stderr, status } = runCli(['--no-foo']);
    assert.equal(status, 1);
    assert.match(stderr, /Error: unknown option "--no-foo"/);
});

test('valid options: value-taking flags consume their values', () => {
    const { stdout, status } = runCli(['-i', '**/*.js', '-e', '**/test/**']);
    assert.equal(status, 0);
    assert.deepEqual(lines(stdout), [
        'node_modules/foo/index.js',
        'src/index.js',
        'src/utils.js',
    ]);
});

test('valid options: --include=value form is accepted', () => {
    const { stdout, status } = runCli(['--include=**/*.js']);
    assert.equal(status, 0);
    assert.deepEqual(lines(stdout), [
        'node_modules/foo/index.js',
        'src/index.js',
        'src/utils.js',
        'test/index.test.js',
    ]);
});

test('valid options: combined short boolean flags are accepted', () => {
    const { stdout, status } = runCli(['-ah']);
    assert.equal(status, 0);
    assert.ok(stdout.includes('Usage: list-files'));
});

test('-- stops option parsing', () => {
    const { stderr, status } = runCli(['--', '--unknown-flag']);
    assert.equal(status, 1);
    assert.doesNotMatch(stderr, /unknown option/);
    assert.match(stderr, /Error accessing directory "--unknown-flag"/);
});
