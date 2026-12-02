import { closeSync, constants, fstatSync, openSync, readSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { parse } from 'jsonc-parser';

const maxBytes = 262144;
const maximumContext = 16384;
const ruleNames = ['never_persist', 'always_ask', 'always_persist'];

export function userConfigPath(home, explicitPath) {
  return explicitPath ?? join(home, '.local', 'share', 'nanomneme', 'nmnm-mcp.jsonc');
}

function readConfig(path, label, required = false) {
  let fd;
  try {
    fd = openSync(path, constants.O_RDONLY | constants.O_NONBLOCK);
  } catch (error) {
    if (!required && error.code === 'ENOENT') return {};
    throw new TypeError(label + ' must be a readable JSONC file');
  }
  try {
    const info = fstatSync(fd);
    if (!info.isFile() || info.size > maxBytes) {
      throw new TypeError(label + ' must be a regular JSONC file of at most 256 KiB');
    }
    const buffer = Buffer.alloc(maxBytes + 1);
    let size = 0, count;
    while (size < buffer.length && (count = readSync(fd, buffer, size, buffer.length - size, null))) size += count;
    if (size > maxBytes) throw new TypeError(label + ' must be at most 256 KiB');
    const errors = [];
    const value = parse(buffer.toString('utf8', 0, size), errors, { allowTrailingComma: true });
    if (errors.length || !isObject(value)) throw new TypeError(label + ' must contain a JSONC object');
    return value;
  } finally {
    closeSync(fd);
  }
}

function isObject(value) {
  return value && typeof value === 'object' && !Array.isArray(value);
}

export function checkUserConfig(path) {
  if (!isAbsolute(path)) throw new TypeError('--config must name an absolute JSONC file');
  readConfig(path, '--config', true);
}

function normalize(value, label) {
  if (value.injection_budget !== undefined && (!Number.isSafeInteger(value.injection_budget) || value.injection_budget < 0)) {
    throw new TypeError(label + ' injection_budget must be a non-negative integer');
  }
  const policy = value.autoretention;
  if (policy !== undefined && (!isObject(policy) || (policy.enabled !== undefined && typeof policy.enabled !== 'boolean'))) {
    throw new TypeError(label + ' autoretention must be an object with an optional boolean enabled');
  }
  for (const name of ruleNames) {
    const rules = value.autoretention?.[name];
    if (rules !== undefined && (!Array.isArray(rules) || rules.some(rule => typeof rule !== 'string' || !rule.trim()))) {
      throw new TypeError(label + ' autoretention.' + name + ' must contain non-empty strings');
    }
  }
  return value;
}

function briefEnabled(value) {
  if (value === undefined) return undefined;
  if (!isObject(value) || Object.keys(value).some(key => key !== 'enabled') ||
    (value.enabled !== undefined && typeof value.enabled !== 'boolean')) return false;
  return value.enabled;
}

export function resolveContextSettings({ cwd, home, configPath }) {
  const user = normalize(readConfig(userConfigPath(home, configPath), 'User settings', configPath !== undefined), 'User settings');
  const project = normalize(readConfig(join(cwd, '.nanomneme/nmnm.jsonc'), 'Project settings'), 'Project settings');
  return {
    budget: Math.min(project.injection_budget ?? user.injection_budget ?? 2000, maximumContext),
    brief: briefEnabled(project.brief) ?? briefEnabled(user.brief) ?? false,
    autoretention: {
      enabled: project.autoretention?.enabled ?? user.autoretention?.enabled ?? false,
      ...Object.fromEntries(ruleNames.map(name => [
        name, [...new Set([...(user.autoretention?.[name] ?? []), ...(project.autoretention?.[name] ?? [])].map(rule => rule.trim()))],
      ])),
    },
  };
}
