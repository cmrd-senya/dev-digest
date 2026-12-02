import { readFileSync, realpathSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

export function isMain(metaUrl) {
  if (!process.argv[1]) return false;
  return pathToFileURL(realpathSync(process.argv[1])).href === metaUrl;
}

export function readJson(path) {
  return JSON.parse(readFileSync(path === '-' ? 0 : path, 'utf8'));
}

export function printJson(value) {
  process.stdout.write(`${JSON.stringify(value, null, 2)}\n`);
}

export function fail(message, code = 64) {
  process.stderr.write(`${message}\n`);
  process.exit(code);
}
