// ─────────────────────────────────────────────────────────────────────────────
// /api/report-card-auth — server-side password check for the Report Card tool.
//
// The canonical variable is REPORT_CARD_PASSWORD. VITE_REPORT_CARD_PASSWORD is
// accepted as a server-side compatibility alias for existing Vercel settings;
// it is read only here and must never be referenced by browser-side code.
//
// Hardening (GHS "better locked than pretending" principle):
//   • timingSafeEqual over a SHA-256 of both values → no length/timing leak
//   • constant dummy hash when the env var is unset → identical response
//     shape and timing for "not configured" (feature disabled, never a hint)
//   • in-memory per-IP attempt limiter: 10 tries / 5 minutes → 429
//   • no CORS (same-origin fetch from index.html); CORS-safe methods only
//   • responses carry no-store and are tiny JSON { ok: boolean }
//
// Env: REPORT_CARD_PASSWORD (preferred) or VITE_REPORT_CARD_PASSWORD (compatibility)
// When UNSET the endpoint answers { ok: false, configured: false } and the
// UI shows "This feature is not configured on the server." — exactly like
// the GHS build-time gate, but the secret never reaches the browser.
// ─────────────────────────────────────────────────────────────────────────────
import crypto from "node:crypto";

const WINDOW_MS = 5 * 60 * 1000; // 5 minutes
const MAX_ATTEMPTS = 10;
const attempts = new Map(); // ip → { count, resetAt }

const sha256 = (s) => crypto.createHash("sha256").update(String(s), "utf8").digest();

// Pre-computed hash of an impossible value — used when the env var is unset
// so both branches run the exact same code path and response timing.
const DUMMY = sha256("bisep-report-card-unset-" + "0".repeat(32));

function clientIp(req) {
  try {
    const fwd = req.headers && req.headers["x-forwarded-for"];
    if (fwd) return String(fwd).split(",")[0].trim();
    return (req.socket && req.socket.remoteAddress) || "unknown";
  } catch {
    return "unknown";
  }
}

function tooManyAttempts(ip) {
  const now = Date.now();
  const a = attempts.get(ip);
  if (!a || now > a.resetAt) {
    attempts.set(ip, { count: 1, resetAt: now + WINDOW_MS });
    return false;
  }
  a.count++;
  return a.count > MAX_ATTEMPTS;
}

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  try {
    if (req.method !== "POST" && req.method !== "GET") {
      res.setHeader("Allow", "GET, POST");
      return res.status(405).json({ ok: false, error: "Method not allowed." });
    }

    const ip = clientIp(req);
    if (tooManyAttempts(ip)) {
      return res
        .status(429)
        .json({ ok: false, error: "Too many attempts. Please wait a few minutes and try again." });
    }

    const secret = process.env.REPORT_CARD_PASSWORD || process.env.VITE_REPORT_CARD_PASSWORD || "";
    const expected = secret ? sha256(secret) : DUMMY;
    const configured = Boolean(secret);

    // Body: { password: "..." } (POST) or ?password= (GET fallback).
    let supplied = "";
    if (req.method === "POST" && typeof req.body === "object" && req.body !== null) {
      supplied = String(req.body.password || "");
    } else if (req.method === "POST" && typeof req.body === "string") {
      try { supplied = String((JSON.parse(req.body) || {}).password || ""); } catch { supplied = ""; }
    } else {
      supplied = String((req.query && req.query.password) || "");
    }

    const given = sha256(supplied);
    const match =
      expected.length === given.length &&
      crypto.timingSafeEqual(expected, given);

    return res.status(200).json({ ok: match, configured });
  } catch (e) {
    return res.status(200).json({ ok: false, configured: false });
  }
}
