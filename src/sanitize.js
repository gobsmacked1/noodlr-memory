import sanitizeFilename from "sanitize-filename";
import { isValidCollection } from "./collections.js";

// Collections are strictly allow-listed (see collections.js). We still run the
// value through sanitize-filename before it is ever used as a path segment, so a
// bad value can never traverse directories even if the allowlist is bypassed.
export function safeCollection(id) {
  const raw = String(id ?? "").trim();
  if (!isValidCollection(raw)) {
    throw new HttpError(400, `Unknown collection "${raw}"`);
  }
  const clean = sanitizeFilename(raw);
  if (!clean || clean !== raw) {
    throw new HttpError(400, `Invalid collection id "${raw}"`);
  }
  return clean;
}

export function safePathSegment(value, label = "value") {
  const clean = sanitizeFilename(String(value ?? ""));
  if (!clean) throw new HttpError(400, `Invalid ${label}`);
  return clean;
}

export function clampInt(value, fallback, min, max) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.trunc(n)));
}

export function clampFloat(value, fallback, min, max) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

const TWO_32 = 2 ** 32;
/** Every hash from 1.3.7 on is at least this; every earlier one is below 2^32. */
const WIDE_MARK = 2 ** 52;

// Stable content hash: the row id in every store, and the key for dedup and hash-based deletes.
//
// Up to 1.3.6 this was FNV-1a/32, which starts colliding in earnest past ~20k chunks in one
// collection -- and a collision silently drops a new chunk as "already stored". It is now 53 bits
// (the widest integer JSON and a JS number carry exactly): bit 52 set as a marker, 20 bits of djb2
// above, and the old FNV-1a/32 value as the low 32 bits. So a new hash can never equal an old one,
// and `legacyHash()` recovers the old value to recognise rows stored before the change -- existing
// stores keep working with no purge and no re-ingest.
export function contentHash(text) {
  let f = 0x811c9dc5;
  let d = 5381;
  const s = String(text ?? "");
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    f = Math.imul(f ^ c, 0x01000193);
    d = ((d << 5) + d + c) | 0;
  }
  return WIDE_MARK + ((d >>> 0) & 0xfffff) * TWO_32 + (f >>> 0);
}

/** The FNV-1a/32 hash a pre-1.3.7 server stored for the same text. */
export function legacyHash(hash) {
  return Number(hash) % TWO_32;
}

export class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}
