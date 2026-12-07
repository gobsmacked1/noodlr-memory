import express from "express";
import { createRouter } from "./routes/vectors.js";
import { HttpError } from "./sanitize.js";
import { log } from "./logger.js";

// Constant-time-ish secret check. The service is localhost-only by default;
// the shared secret defends against other local processes / CSRF-style abuse.
function authMiddleware(secret) {
  return (req, res, next) => {
    if (!secret) return next(); // dev mode (warned at startup)
    const provided = req.get("x-noodlr-secret") || "";
    if (provided.length === secret.length && timingSafeEqual(provided, secret)) return next();
    return res.status(401).json({ error: "unauthorized" });
  };
}

function timingSafeEqual(a, b) {
  let diff = a.length ^ b.length;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i % b.length);
  return diff === 0;
}

export function createApp(config, store) {
  const app = express();
  app.disable("x-powered-by");
  app.use(express.json({ limit: `${config.maxBodyMb}mb` }));

  // CORS reflects any Origin: the module calls us from whatever host serves Foundry, which we cannot
  // know in advance. That makes NOODLR_MEMORY_SECRET the real gate — a service without one answers
  // any web page that can reach it (startup warns about exactly this).
  app.use((req, res, next) => {
    res.set("Access-Control-Allow-Origin", req.get("origin") || "*");
    res.set("Access-Control-Allow-Headers", "content-type,x-noodlr-secret");
    res.set("Access-Control-Allow-Methods", "GET,POST,OPTIONS");
    if (req.method === "OPTIONS") return res.sendStatus(204);
    next();
  });

  app.use(authMiddleware(config.secret));
  app.use("/v1", createRouter(store));

  app.use((err, _req, res, _next) => {
    // Body-parser errors (413 too large, 400 bad JSON) carry their own 4xx status; reporting them as
    // a 500 blamed the service for a malformed request and logged it as a server error.
    const own = Number(err?.status ?? err?.statusCode);
    const status = err instanceof HttpError ? err.status : own >= 400 && own < 500 ? own : 500;
    if (status >= 500) log.error(err);
    res.status(status).json({ error: err.message || "internal error" });
  });

  return app;
}
