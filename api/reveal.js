import { createHash } from "node:crypto";

const headers = {
  "Content-Type": "application/json; charset=utf-8",
  "Cache-Control": "private, no-store, max-age=0",
  "X-Robots-Tag": "noindex, nofollow",
  "Referrer-Policy": "no-referrer",
  "X-Content-Type-Options": "nosniff"
};
const respond = (status, body, extra = {}) => new Response(JSON.stringify(body), {
  status, headers: { ...headers, ...extra }
});

export default {
  async fetch(request) {
    if (request.method !== "POST") return respond(405, { error: "method" }, { Allow: "POST" });
    if (!request.headers.get("content-type")?.startsWith("application/json"))
      return respond(400, { error: "invalid" });
    try {
      const length = Number(request.headers.get("content-length") || 0);
      if (length > 512) return respond(400, { error: "invalid" });
      const raw = await request.text();
      if (raw.length > 512) return respond(400, { error: "invalid" });
      let payload;
      try { payload = JSON.parse(raw); } catch { return respond(400, { error: "invalid" }); }
      if (typeof payload?.code !== "string" || !/^[A-Za-z0-9_-]{32}$/.test(payload.code))
        return respond(404, { error: "unavailable" });
      const env = process.env.LORDRE_EVENT_INVITATIONS_2026;
      if (!env) return respond(503, { error: "unavailable" });
      const assignments = JSON.parse(env);
      const digest = createHash("sha256").update(payload.code).digest("hex");
      const designIndex = Object.hasOwn(assignments, digest) ? assignments[digest] : null;
      if (!Number.isInteger(designIndex) || designIndex < 0 || designIndex >= 7)
        return respond(404, { error: "unavailable" });
      return respond(200, { designIndex });
    } catch {
      return respond(503, { error: "unavailable" });
    }
  }
};
