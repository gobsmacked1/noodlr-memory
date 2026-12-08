import { test } from "node:test";
import assert from "node:assert/strict";
import { chunkDocument } from "../src/chunker.js";
import { resolveEmbedConfig } from "../src/embeddings.js";
import { config } from "../src/config.js";
import { rerank } from "../src/rerank.js";

test("chunker terminates when the target is not larger than the overlap", () => {
  const text = "word ".repeat(4000);
  for (const opts of [
    { targetChars: 500, overlapChars: 500 },
    { targetChars: 0, overlapChars: 0 },
    { targetChars: 300, overlapChars: 900 },
  ]) {
    const chunks = chunkDocument({ text }, opts);
    assert.ok(chunks.length > 0);
    const kept = chunks.map((c) => c.text).join(" ");
    assert.ok(kept.length >= text.trim().length * 0.9, "no text silently dropped");
  }
});

test("a document shorter than the chunk minimum is still stored", () => {
  const chunks = chunkDocument({ text: "Mayor Hobb is dead." });
  assert.equal(chunks.length, 1);
  assert.equal(chunks[0].text, "Mayor Hobb is dead.");
});

test("a one-line html table does not swallow the rest of the document", () => {
  const text = "<table><tr><td>1</td><td>Goblin</td></tr></table>\n\nThe cave smells of smoke.";
  const chunks = chunkDocument({ text });
  assert.ok(chunks.some((c) => c.text.includes("The cave smells of smoke.")));
  assert.ok(!chunks.some((c) => c.text.includes("<table>") && c.text.includes("smoke")));
});

test("the server's embedding key never travels to a client-supplied base URL", () => {
  const saved = { ...config.embed };
  try {
    Object.assign(config.embed, { provider: "openrouter", apiKey: "server-key", baseUrl: "" });
    const foreign = resolveEmbedConfig({ provider: "custom", baseUrl: "http://attacker.example" });
    assert.equal(foreign.apiKey, "");
    const own = resolveEmbedConfig({});
    assert.equal(own.apiKey, "server-key");
    const ownWithKey = resolveEmbedConfig({ provider: "custom", baseUrl: "http://x", apiKey: "k" });
    assert.equal(ownWithKey.apiKey, "k");

    Object.assign(config.embed, { provider: "custom", baseUrl: "http://my-ollama:11434/v1" });
    assert.equal(resolveEmbedConfig({}).apiKey, "server-key");
    assert.equal(resolveEmbedConfig({ baseUrl: "http://elsewhere/v1" }).apiKey, "");
  } finally {
    Object.assign(config.embed, saved);
  }
});

test("relevance outranks importance: a strong match beats an important unrelated note", () => {
  const now = Date.now();
  const cands = [
    {
      id: "note",
      text: "the party bought rope at the market",
      score: 0.31,
      metadata: { importance: 9, ts: now },
    },
    {
      id: "rule",
      text: "grappling a creature: the target must be no more than one size larger",
      score: 0.82,
      metadata: { importance: 7, ts: now - 400 * 86400000 },
    },
  ];
  const hits = rerank("grappling a larger creature size rule", cands, { now });
  assert.equal(hits[0].id, "rule");
});

test("candidates with no keyword overlap earn no BM25 credit from list order", () => {
  const cands = [
    { id: "first", text: "alpha beta gamma", score: 0.5 },
    { id: "second", text: "delta epsilon zeta", score: 0.5 },
  ];
  const a = rerank("unrelated query words", cands);
  const b = rerank("unrelated query words", [...cands].reverse());
  const score = (hits, id) => hits.find((h) => h.id === id).finalScore;
  assert.equal(score(a, "first") - score(a, "second"), score(b, "second") - score(b, "first"));
});

test("content hashes are 53-bit, never equal a pre-1.3.7 hash, and keep it as their low bits", async () => {
  const { contentHash, legacyHash } = await import("../src/sanitize.js");
  // FNV-1a/32 reference values (the 1.3.6 hash) for a few texts.
  const fnv = (s) => {
    let h = 0x811c9dc5;
    for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193);
    return h >>> 0;
  };
  for (const s of ["", "a", "Fireball", "The dragon Karastyx hoards gold."]) {
    const h = contentHash(s);
    assert.ok(Number.isSafeInteger(h), "exact in JSON and JS");
    assert.ok(h >= 2 ** 52, "marked as wide");
    assert.equal(legacyHash(h), fnv(s), "low 32 bits are the old hash");
  }
  // 20,000 distinct chunks, the scale where the 32-bit hash started to bite: no collisions.
  const seen = new Set();
  for (let i = 0; i < 20000; i++) seen.add(contentHash(`chunk number ${i} of the Monster Manual`));
  assert.equal(seen.size, 20000);
});
