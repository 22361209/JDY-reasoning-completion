import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
import {verifyInputPins} from './local-runtime.mjs';
const modulePath='/Users/linzhenyue/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright/index.mjs';
const executablePath='/Users/linzhenyue/Library/Caches/ms-playwright/chromium-1234/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing';
export async function loadPinnedChromium(plan) {
 assert(plan.browser?.modulePath===modulePath&&plan.browser.executablePath===executablePath,'MIGRATION_PINNED_BROWSER_PATH');
 assert(plan.browser.files.length===505&&createHash('sha256').update(JSON.stringify(plan.browser.files,(_,v)=>v&&typeof v==='object'&&!Array.isArray(v)?Object.fromEntries(Object.entries(v).sort(([a],[b])=>a.localeCompare(b))):v)).digest('hex')==='bc07499655acbd3cc8286240718fb5f43435dd027f6409f212d59a3a7e72fecb','MIGRATION_COMPLETE_BROWSER_PINSET');
 assert(plan.browser.files.some(p=>p.path===modulePath)&&plan.browser.files.some(p=>p.path===executablePath),'MIGRATION_BROWSER_PINS_REQUIRED');
 await verifyInputPins(plan.browser.files,fs);
 const {chromium}=await import(pathToFileURL(modulePath).href);
 return Object.freeze({launch:async options=>{assert.deepEqual(options,{headless:false},'MIGRATION_HEADED_MANUAL_ONLY');await verifyInputPins(plan.browser.files,fs);return chromium.launch({headless:false,executablePath});}});
}
