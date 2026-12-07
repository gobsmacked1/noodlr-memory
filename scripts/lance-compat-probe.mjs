#!/usr/bin/env node
/**
 * Storage-compatibility probe for a @lancedb/lancedb upgrade.
 *
 *   node scripts/lance-compat-probe.mjs write <dir>   # with the OLD version installed
 *   node scripts/lance-compat-probe.mjs read  <dir>   # after upgrading: must find the same rows
 *
 * Writes a small table through LanceStore (the service's own code path), then reads it back,
 * deletes a row, adds one, and re-queries — every operation the service performs on an existing
 * table. Exits non-zero on any mismatch.
 */
import { readFileSync } from "node:fs";
import { LanceStore } from "../src/stores/lance-store.js";
import { embedTexts } from "../src/embeddings.js";
import { chunkDocument } from "../src/chunker.js";

const [mode, dir] = process.argv.slice(2);
if (!["write", "read"].includes(mode) || !dir) {
  console.error("usage: node scripts/lance-compat-probe.mjs write|read <dir>");
  process.exit(2);
}

const store = new LanceStore({ lancedbUri: dir });
await store.init();
let version = "?";
try {
  const pkg = new URL("../node_modules/@lancedb/lancedb/package.json", import.meta.url);
  version = JSON.parse(readFileSync(pkg, "utf8")).version;
} catch {
  /* version is informational */
}
console.log(`lancedb ${version} at ${dir}`);

const docs = [
  "The rogue Vex hid a silver dagger under the floorboards of the tavern in Neverwinter.",
  "A recipe for pumpkin soup: simmer squash, cream, and nutmeg for twenty minutes.",
  "The dragon Karastyx hoards gold beneath the Sunless Citadel and guards a ruby crown.",
];

if (mode === "write") {
  const items = docs.flatMap((text) => chunkDocument({ text }));
  const vectors = await embedTexts(
    items.map((i) => i.text),
    { provider: "mock" },
  );
  await store.upsert("gm_lore", items.map((c, i) => ({ ...c, vector: vectors[i] })));
  console.log(`wrote ${(await store.listHashes("gm_lore")).length} rows`);
  process.exit(0);
}

const fail = (msg) => {
  console.error(`FAIL: ${msg}`);
  process.exit(1);
};
const before = await store.listHashes("gm_lore");
if (before.length !== docs.length) fail(`expected ${docs.length} rows, found ${before.length}`);
const [q] = await embedTexts(["Where did Vex hide the silver dagger?"], { provider: "mock" });
const hits = await store.query("gm_lore", q, 3, 0);
if (!hits.length || !/Vex/.test(hits[0].text)) fail("old rows not searchable");
await store.remove("gm_lore", { hashes: [before[0]] });
const extra = chunkDocument({ text: "Mayor Hobb was found dead in the square." });
const [ev] = await embedTexts([extra[0].text], { provider: "mock" });
await store.upsert("gm_lore", [{ ...extra[0], vector: ev }]);
const after = await store.listHashes("gm_lore");
if (after.length !== docs.length) fail(`expected ${docs.length} rows after delete+add, found ${after.length}`);
const stats = await store.stats();
console.log(`read OK: ${before.length} old rows searchable; delete+add OK; stats ${JSON.stringify(stats)}`);
