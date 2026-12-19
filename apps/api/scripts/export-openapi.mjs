#!/usr/bin/env node
// Exports the live OpenAPI document to docs/openapi.json.
// Usage: API_URL=http://localhost:4000 npm run openapi -w @aurevia/api
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const base = process.env.API_URL ?? 'http://localhost:4000';
const res = await fetch(`${base}/api/docs-json`);
if (!res.ok) {
  console.error(`Failed to fetch ${base}/api/docs-json (HTTP ${res.status})`);
  process.exit(1);
}
const doc = await res.json();
const out = path.resolve(here, '..', '..', '..', 'docs', 'openapi.json');
mkdirSync(path.dirname(out), { recursive: true });
writeFileSync(out, JSON.stringify(doc));
console.log(`OpenAPI document written to ${out} (${Object.keys(doc.paths ?? {}).length} paths)`);
