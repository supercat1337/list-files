// @ts-check

import fs from 'node:fs';
import path from 'node:path';
import { parse as parseToml } from 'smol-toml';

/**
 * @typedef {object} ConfigFile
 * @property {string[]} [include] - Base include patterns
 * @property {string[]} [exclude] - Base exclude patterns
 * @property {boolean} [gitignore] - Respect .gitignore by default
 * @property {boolean} [absolute] - Print absolute paths by default
 * @property {string} [relative_to] - Default base directory for relative paths
 * @property {string} [output] - Default output file
 */

/**
 * Loads and validates a config file.
 * Configuration is always explicit: this function is only called when the
 * user passed `-c/--config`. There is no auto-discovery, so there is no
 * "disabled" state and no `--no-config` flag.
 * @param {string} configPath
 * @returns {ConfigFile}
 */
export function loadConfig(configPath) {
    const resolved = path.resolve(configPath);
    if (!fs.existsSync(resolved)) {
        throw new Error(`Config file not found: ${resolved}`);
    }
    const raw = fs.readFileSync(resolved, 'utf8');
    /** @type {Record<string, unknown>} */
    let parsed;
    try {
        parsed = /** @type {Record<string, unknown>} */ (parseToml(raw));
    } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        throw new Error(`Failed to parse config ${resolved}: ${message}`);
    }
    return validate(parsed, resolved);
}

/**
 * Narrows the raw TOML object to `ConfigFile`.
 * Unknown keys are ignored so a config written for a newer version does
 * not break an older one.
 * @param {Record<string, unknown>} raw
 * @param {string} configPath
 * @returns {ConfigFile}
 */
function validate(raw, configPath) {
    /** @type {ConfigFile} */
    const result = {};

    for (const key of /** @type {const} */ (['include', 'exclude'])) {
        const value = raw[key];
        if (value === undefined) {continue;}
        if (!Array.isArray(value) || !value.every(v => typeof v === 'string')) {
            throw new Error(`Config ${configPath}: "${key}" must be an array of strings`);
        }
        result[key] = value;
    }

    for (const key of /** @type {const} */ (['gitignore', 'absolute'])) {
        const value = raw[key];
        if (value === undefined) {continue;}
        if (typeof value !== 'boolean') {
            throw new Error(`Config ${configPath}: "${key}" must be a boolean`);
        }
        result[key] = value;
    }

    for (const key of /** @type {const} */ (['relative_to', 'output'])) {
        const value = raw[key];
        if (value === undefined) {continue;}
        if (typeof value !== 'string' || value.length === 0) {
            throw new Error(`Config ${configPath}: "${key}" must be a non-empty string`);
        }
        result[key] = value;
    }

    return result;
}
