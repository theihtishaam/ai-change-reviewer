// Run from an isolated checkout of a trusted implementation. Values are in cents.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const inputs = JSON.parse(readFileSync(0,'utf8'));
const { total } = await import(pathToFileURL(resolve('checkout.mjs')).href);
const results = [];
for (const input of inputs) results.push(await total(input));
process.stdout.write(JSON.stringify(results));
