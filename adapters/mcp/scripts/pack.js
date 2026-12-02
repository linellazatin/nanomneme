import { execFileSync } from 'node:child_process';
import { cpSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const checkout = fileURLToPath(new URL('../../..', import.meta.url));
const readJson = path => JSON.parse(readFileSync(path, 'utf8'));

function copyPackage(source, destination, manifest) {
  for (const name of ['package.json', ...manifest.files]) {
    const target = join(destination, name);
    mkdirSync(dirname(target), { recursive: true });
    cpSync(join(source, name), target, { recursive: true });
  }
}

export function packMcp(outputDirectory) {
  const lock = readJson(join(checkout, 'package-lock.json')).packages;
  const source = join(checkout, 'adapters/mcp');
  const core = join(checkout, 'packages/nmnm-core');
  const manifest = readJson(join(source, 'package.json'));
  const stage = mkdtempSync(join(tmpdir(), 'nmnm-mcp-pack-'));
  try {
    copyPackage(source, stage, manifest);

    const copied = new Set();
    function copyDependency(name) {
      if (copied.has(name)) return;
      const key = 'node_modules/' + name;
      const isCore = name === '@openlines/nmnm-core';
      const directory = isCore ? core : join(checkout, key);
      const expected = isCore ? lock['packages/nmnm-core'] : lock[key];
      if (!lstatSync(directory).isDirectory()) throw new Error('Expected a physical dependency directory for ' + name);
      const pkg = readJson(join(directory, 'package.json'));
      if (pkg.name !== name || pkg.version !== expected?.version) {
        throw new Error('Checkout dependency differs from the lock for ' + name + '. Run npm ci.');
      }
      const destination = join(stage, key);
      if (isCore) copyPackage(directory, destination, pkg);
      else cpSync(directory, destination, {
        recursive: true, filter: path => path === directory || basename(path) !== 'node_modules',
      });
      copied.add(name);
      for (const dependency of Object.keys(pkg.dependencies ?? {})) {
        const parent = isCore ? 'packages/nmnm-core' : key;
        if (lock[parent + '/node_modules/' + dependency]) throw new Error('Unsupported nested dependency for ' + name);
        copyDependency(dependency);
      }
    }
    for (const name of Object.keys(manifest.dependencies)) {
      if (lock['adapters/mcp/node_modules/' + name]) throw new Error('Unsupported nested dependency for nmnm-mcp');
      copyDependency(name);
    }

    const destination = resolve(outputDirectory);
    mkdirSync(destination, { recursive: true });
    const result = JSON.parse(execFileSync('npm', [
      'pack', '--offline', '--ignore-scripts', '--json', '--pack-destination', destination,
    ], { cwd: stage, encoding: 'utf8' }));
    const packed = Array.isArray(result) ? result[0] : result[manifest.name];
    if (packed?.name !== manifest.name || packed.version !== manifest.version ||
      typeof packed.filename !== 'string' || basename(packed.filename) !== packed.filename || !packed.filename.endsWith('.tgz')) {
      throw new Error('Unexpected npm pack metadata for ' + manifest.name);
    }
    return join(destination, packed.filename);
  } finally {
    rmSync(stage, { recursive: true, force: true });
  }
}

if (import.meta.main) {
  if (process.argv.length !== 3) {
    process.stderr.write('Usage: npm run mcp:pack -- <output-directory>\n');
    process.exitCode = 1;
  } else {
    console.log(packMcp(process.argv[2]));
  }
}
