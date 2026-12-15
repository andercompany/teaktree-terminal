// Refreshes src/data/asset-names.json: asset code → full name (BTC → Bitcoin).
// Binance's pair list only has codes, so names come from Binance's public asset
// list. That endpoint is unofficial, so the app never calls it at runtime: this
// script is run by hand before a release and the result is committed.
//
//   node scripts/update-asset-names.mjs

import { writeFileSync } from "node:fs";

const URL = "https://www.binance.com/bapi/asset/v2/public/asset/asset/get-all-asset";
const res = await fetch(URL);
if (!res.ok) throw new Error(`Binance answered ${res.status}`);
const { data } = await res.json();

const names = {};
for (const a of data) {
  const code = String(a.assetCode ?? "").trim();
  const name = String(a.assetName ?? "").trim();
  if (code && name && name.toUpperCase() !== code.toUpperCase()) names[code] = name;
}
const sorted = Object.fromEntries(Object.entries(names).sort(([a], [b]) => a.localeCompare(b)));
const out = new globalThis.URL("../src/data/asset-names.json", import.meta.url);
writeFileSync(out, JSON.stringify(sorted, null, 0).replace(/","/g, '",\n"') + "\n");
console.log(`Wrote ${Object.keys(sorted).length} asset names.`);
