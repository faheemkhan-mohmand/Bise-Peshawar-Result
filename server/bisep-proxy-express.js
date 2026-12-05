// ─────────────────────────────────────────────────────────────────────────────
// Standalone Express host for the SAME handlers that Vercel runs.
//
// Use this when your static site lives on cPanel / Apache / NGINX (the zip's
// .htaccess / nginx-bisep.conf setups) and you cannot run Vercel serverless
// functions there. Run this on any Node 18+ box, then point the site at it:
//
//   1. npm install
//   2. REPORT_CARD_PASSWORD='your-staff-password' PORT=8787 node server/bisep-proxy-express.js
//      (or use VITE_REPORT_CARD_PASSWORD as a server-side compatibility alias)
//   3. In index.html set:  var BISEP_PROXY_BASE = "https://your-node-host:8787";
//      (the API is served with permissive CORS, exactly like the Vercel one)
//
// The handlers are imported UNCHANGED from api/ — Express's res.status().json()
// / req.query surface matches the Vercel signature, so there is zero
// behavioural difference between the two deployments.
// ─────────────────────────────────────────────────────────────────────────────

import express from "express";
import proxyHandler from "../api/bisep-proxy.js";
import authHandler from "../api/report-card-auth.js";

const app = express();
const PORT = process.env.PORT || 8787;

// Enable compression-free JSON responses + trust proxy for edge caches
app.set("trust proxy", true);
app.disable("x-powered-by");

// Vercel parses JSON bodies before the handler runs; mirror that for the
// auth endpoint (the proxy handler never reads a body).
app.use(express.json({ limit: "16kb" }));

// Same health-check shape as Vercel's root (harmless, useful for uptime pings)
app.get("/", (_req, res) => {
  res.status(200).json({
    ok: true,
    service: "bisep-proxy (standalone express)",
    usage: "?mode=current or ?roll=<number> · POST /api/report-card-auth {password}",
  });
});

// The proxy — identical contract to Vercel: /api/bisep-proxy
app.all("/api/bisep-proxy", proxyHandler);

// Report Card password gate — identical contract to Vercel
app.all("/api/report-card-auth", authHandler);

// 404 for everything else
app.use((_req, res) => {
  res.status(404).json({ ok: false, found: false, error: "Not found." });
});

app.listen(PORT, () => {
  console.log("[bisep-proxy] standalone listening on :" + PORT);
  console.log("[bisep-proxy] endpoint: http://localhost:" + PORT + "/api/bisep-proxy?mode=current");
  console.log("[bisep-proxy] auth:      http://localhost:" + PORT + "/api/report-card-auth");
  const reportCardSecret = process.env.REPORT_CARD_PASSWORD || process.env.VITE_REPORT_CARD_PASSWORD;
  console.log("[bisep-proxy] Report Card password " + (reportCardSecret ? "is SET" : "NOT set — the Report Card gate answers 'not configured'"));
});
