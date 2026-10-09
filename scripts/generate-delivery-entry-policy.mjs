import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { buildDeliveryEntryPolicies, renderDeliveryEntryPolicies } from './helpers/delivery-entry-policy.mjs';
const root = path.resolve(import.meta.dirname, '..');
const json = (name) => JSON.parse(readFileSync(path.join(root, name), 'utf8'));
const content = renderDeliveryEntryPolicies(buildDeliveryEntryPolicies(json('config/feature-delivery-status.json'), json('config/effective-feature-scope.json')));
const output = path.join(root, 'frontend/src/app/deliveryEntryPolicy.generated.ts');
if (process.argv.includes('--check')) {
  if (readFileSync(output, 'utf8') !== content) throw new Error('Delivery entry projection is stale; run node scripts/generate-delivery-entry-policy.mjs');
} else writeFileSync(output, content);
console.log(JSON.stringify({ ok: true, mode: process.argv.includes('--check') ? 'check' : 'generate' }));
