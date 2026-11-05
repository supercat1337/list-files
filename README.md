# @supercat1337/list-files

CLI tool to recursively list all files in a directory.
Supports glob-based include/exclusion patterns, `.gitignore` integration, relative or absolute paths, and explicit TOML configuration. Powered by `fast-glob`.

## Features

- Recursively scan any directory (default: current directory)
- **Include** only files matching glob patterns (`--include`, repeatable, default: `**/*`)
- **Exclude** files/folders by glob pattern (`--exclude`, repeatable)
- **Respect `.gitignore`** (`--gitignore`) — no need to duplicate ignore rules on the command line
- **TOML config files** (`-c/--config`) — keep common options in a file instead of retyping long command lines
- Custom base directory for relative paths (`--relative-to`) or absolute paths (`--absolute`)
- Cross-platform (POSIX paths with `/`)
- Includes hidden files (dotfiles) by default

## Installation

### Global (recommended for CLI use)

```bash
npm install -g @supercat1337/list-files
```

After installation, `list-files` is on your `PATH`:

```bash
list-files --help
```

### Local (per project)

```bash
npm install --save-dev @supercat1337/list-files
npx @supercat1337/list-files .
```

Or wire it into a `package.json` script:

```json
{
    "scripts": {
        "files": "list-files --gitignore -i '**/*.js'"
    }
}
```

Note: inside `package.json` scripts the short `list-files` form works because
npm resolves the bin from `node_modules/.bin/`, regardless of the package scope.

### One-off

```bash
npx @supercat1337/list-files .
```

### From source

```bash
git clone https://github.com/supercat1337/list-files.git
cd list-files
npm install
npm link
```

## Requirements

- Node.js **18+** (ES modules support)

## Usage

```
list-files [options] [directory]
```

If no `directory` is given, the current working directory is scanned.

### Options

| Option                | Alias | Description                                                            |
| --------------------- | ----- | ---------------------------------------------------------------------- |
| `--include <pattern>` | `-i`  | Include files matching a glob pattern (repeatable, default: `**/*`)    |
| `--exclude <pattern>` | `-e`  | Exclude files/directories by glob pattern (repeatable)                 |
| `--gitignore`         |       | Respect `.gitignore` from the target directory (or nearest parent)     |
| `--absolute`          | `-a`  | Print absolute file paths                                              |
| `--relative-to <dir>` |       | Base directory for relative paths (default: current working directory) |
| `--output <file>`     | `-o`  | Write output to a file instead of stdout                               |
| `--config <file>`     | `-c`  | Load options from a TOML config file (see below)                       |
| `--help`              | `-h`  | Show help screen                                                       |

- `--include` can be repeated; the final set is the union of all patterns.
- `--exclude` can be repeated; excludes are applied after includes.
- Boolean flags accept `--no-<flag>` (`--no-gitignore`, `--no-absolute`, `--no-a`) to
  override values enabled in a config file. Both the long and the short alias work.
- Patterns follow [fast-glob syntax](https://github.com/mrmlnc/fast-glob#pattern-syntax).

## Configuration file

Repeating the same options on every run gets old fast. Put them in a TOML file
and pass it with `-c/--config`.

The file is **never auto-discovered** — it is read only when `-c` is passed.
This keeps behavior explicit: the same command produces the same output
regardless of which files happen to live in the project directory.

### Example `list-files.toml`

```toml
# Base include patterns.
# - If the CLI passes at least one -i, the CLI list replaces this entirely.
# - Otherwise this list is used as-is.
# - If neither is set, the default is ["**/*"].
include = ["**/*.js", "**/*.ts"]

# Base exclude patterns. CLI -e flags are appended to this list
# (deduplicated). Exclusion is always additive.
#
# For directory patterns, prefer matching the directory itself (no
# trailing /**) so the walk prunes it entirely instead of descending
# into it. File patterns (e.g. "**/*.test.js") are unaffected.
exclude = [
    "**/node_modules",
    "**/.git",
    "**/coverage",
    "**/dist",
    "**/.next",
    "**/*.test.js",
]

# Default for --gitignore. Turn off per-run with --no-gitignore.
gitignore = true

# Default for --absolute. Turn off per-run with --no-absolute.
absolute = false

# Default base for relative paths (same as --relative-to).
# Resolved against process.cwd(), not against the config file location.
# relative_to = "."

# Default output file (same as --output).
# output = "files.txt"
```

With this file, day-to-day invocations shrink to:

```bash
list-files -c list-files.toml .                       # uses everything above
list-files -c list-files.toml -i "src/**/*.ts" .      # replaces include, keeps excludes
list-files -c list-files.toml --no-gitignore .        # disables gitignore for this run
list-files -c list-files.toml -o files.txt .          # overrides output
```

### Merge rules

| Option                  | Config + CLI                                                                      |
| ----------------------- | --------------------------------------------------------------------------------- |
| `include`               | CLI **replaces** if any `-i` was passed; else config; else `["**/*"]`             |
| `exclude`               | **Merged** (config first, CLI appended, deduplicated)                             |
| `gitignore`, `absolute` | CLI wins when explicitly set (including `--no-<flag>`); else config; else `false` |
| `relative_to`, `output` | CLI wins when set; else config; else default                                      |

Why `include` replaces but `exclude` merges: "what to include" is the primary
intent of a run; combining two unrelated include sets rarely matches
expectations. "What not to show" is additive by nature.

### Validation

Invalid values throw an error naming the file and the key:

```
   Error: Config /home/you/project/list-files.toml: "exclude" must be an array of strings
```

Unknown keys are silently ignored, so a config written for a newer version
does not break an older one.

## Examples

### Basic listing

```bash
list-files
```

Output (relative paths to current working directory):

```
src/index.js
README.md
package.json
```

### Scan a specific directory

```bash
list-files ./lib
```

### Include only specific file types

```bash
list-files --include "*.js"
list-files -i "src/**/*.ts" -i "lib/**/*.ts"
```

### Exclude patterns

```bash
list-files --exclude "**/*.test.js"
list-files -e "node_modules/**" -e "dist/**" -e "*.log"
```

### Respect `.gitignore`

```bash
list-files --gitignore
```

Reads the nearest `.gitignore` at or above the target directory. Patterns like
`node_modules`, `dist`, and `*.log` are applied automatically — no need to
repeat them as `--exclude` flags.

Negation rules (`!important.log`) are honored. In that case `list-files` may
fall back to post-filtering (no directory pruning), which is correct but
slightly slower.

### Custom base for relative paths

```bash
# List contents of ./src, paths relative to the current directory
list-files --relative-to . ./src
# → src/index.js, src/utils.js

# List everything, paths relative to ./src
list-files --relative-to ./src .
# → ../README.md, ../package.json, index.js, utils.js
```

Without `--relative-to`, paths are relative to `process.cwd()`.

### Combine include and exclude

```bash
list-files -i "**/*.js" -e "**/*.test.js"
```

### Combine `.gitignore` with additional filters

```bash
list-files --gitignore -i "**/*.js"
list-files --gitignore --relative-to ./src .
```

### Write output to a file

```bash
list-files -o files.txt
list-files ./src -i "*.js" -o output.txt
list-files --gitignore -o files.txt
```

### Absolute paths

```bash
list-files --absolute
```

### Config file

```bash
list-files -c list-files.toml .
list-files -c list-files.toml -i "src/**/*.ts" .
list-files -c list-files.toml --no-gitignore -o files.txt .
```

### Combine all options

```bash
list-files ./project --gitignore -i "**/*.js" -e "**/*.min.js" --absolute
list-files -c list-files.toml --relative-to . .
```

### Use with `xargs` or `grep`

```bash
list-files | grep "config"
list-files --absolute | xargs -d '\n' cat
list-files --gitignore --absolute | xargs -d '\n' wc -l
```

`xargs -d '\n'` is used because file names may contain spaces. On BSD systems
where `-d` is unavailable, use `xargs -0` with a NUL-emitting wrapper, or fall
back to `xargs -I{}` per line. On Windows, run the above under WSL or replace
`xargs` with PowerShell (e.g. `Get-Content (list-files --absolute)`).

## How it works

1. If `-c/--config` is passed, loads and validates the TOML file. No
   auto-discovery — without `-c`, no config is read.
2. Merges CLI options with config values (see **Merge rules**).
3. Resolves the target directory (or uses `.`).
4. If `--gitignore` is enabled, locates the nearest `.gitignore` at or above
   the target directory and prepares it:
    - the `ignore` package instance is used for exact post-filtering;
    - when the file lives directly in the target directory and contains no
      negations, patterns without path separators are also converted to
      `fast-glob` ignore rules for pruning. A single negation disables pruning
      entirely; patterns containing `/` are skipped individually. Pruning is a
      best-effort optimization — correctness is always guaranteed by
      post-filtering.
5. Runs `fast-glob` with the resolved include patterns and a combined ignore
   list (`--exclude` patterns + `.gitignore` prune patterns).
6. Applies the `.gitignore` post-filter (if any) to the results.
7. Outputs each path:
    - absolute when `--absolute` is set,
    - relative to `--relative-to` when provided,
    - relative to `process.cwd()` otherwise.
8. Normalizes Windows backslashes to forward slashes.

## License

MIT
