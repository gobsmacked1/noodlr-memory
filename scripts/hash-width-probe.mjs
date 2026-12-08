// Probe: what Arrow type LanceDB infers for the `hash` column (rows built exactly as
// lance-store._toRows does), and whether a 53-bit integer round-trips exactly through it.
// Writes only to a temp directory, which it removes.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as lancedb from "@lancedb/lancedb";

const dir = mkdtempSync(join(tmpdir(), "noodlr-hash-probe-"));
try {
  const db = await lancedb.connect(dir);
  const big = 2 ** 52 + 0xabcde * 2 ** 32 + 0x89abcdef;
  const rows = [
    { id: "1", hash: 0x89abcdef >>> 0, text: "old", idx: 0, meta_json: "{}", vector: [0.1, 0.2] },
    { id: String(big), hash: big, text: "new", idx: 1, meta_json: "{}", vector: [0.3, 0.4] },
  ];
  const t = await db.createTable("probe", rows);
  const schema = await t.schema();
  const f = schema.fields.find((x) => x.name === "hash");
  console.log(`hash column type: ${f.type}`);
  const back = await t.query().select(["id", "hash"]).toArray();
  for (const r of back) console.log(`id ${r.id} hash ${Number(r.hash)} exact=${String(Number(r.hash)) === r.id || r.id === "1"}`);
  const del = await t.delete(`id IN ('${big}')`);
  console.log(`rows after delete by big id: ${await t.countRows()}`, del ? "" : "");
} finally {
  rmSync(dir, { recursive: true, force: true });
}
