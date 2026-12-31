import resources from "../website/data/sample-resources.json" with { type: "json" };

const published = new Set(resources.map(resource => resource.id));
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

async function digest(value) {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(bytes), byte => byte.toString(16).padStart(2, "0")).join("");
}

async function feedback(db, ids, voter, desired) {
  const query = db.prepare(`
    SELECT ids.value AS id, COUNT(h.voter) AS total,
           COALESCE(MAX(h.voter = ?), 0) AS voted
    FROM json_each(?) AS ids
    LEFT JOIN helpful AS h ON h.resource_id = ids.value
    GROUP BY ids.value
  `).bind(voter, JSON.stringify(ids));
  let result;
  if (desired === undefined) {
    result = await query.all();
  } else {
    const change = db.prepare(desired
      ? "INSERT INTO helpful(resource_id, voter) VALUES (?, ?) ON CONFLICT DO NOTHING"
      : "DELETE FROM helpful WHERE resource_id = ? AND voter = ?"
    ).bind(ids[0], voter);
    // D1 runs the write and its readback in a single batch transaction.
    [, result] = await db.batch([change, query]);
  }
  return result.results.map(({ id, total, voted }) => ({ id, total, voted: voted === 1 }));
}

export default {
  async fetch(request, env) {
    const origin = request.headers.get("Origin");
    if (!origin || (origin !== env.SITE_ORIGIN && origin !== env.PREVIEW_ORIGIN)) {
      return new Response(null, { status: 403 });
    }
    const headers = {
      "Access-Control-Allow-Origin": origin,
      "Vary": "Origin",
      "Access-Control-Allow-Methods": "POST",
      "Access-Control-Allow-Headers": "Content-Type",
      "Access-Control-Max-Age": "600",
      "Cache-Control": "no-store",
    };
    const fail = status => new Response(null, { status, headers });
    const path = new URL(request.url).pathname;
    if (path !== "/counts" && path !== "/vote") return fail(404);
    if (request.method === "OPTIONS") return fail(204);
    if (request.method !== "POST") return fail(405);
    if (request.headers.get("Content-Type") !== "application/json") return fail(415);
    const length = Number(request.headers.get("Content-Length"));
    if (!length || length > 4096) return fail(413);

    try {
      const ip = request.headers.get("CF-Connecting-IP");
      if (ip && !(await env.NETWORK.limit({ key: await digest(ip) })).success) return fail(429);
      const body = await request.json().catch(() => null);
      if (typeof body?.browser !== "string" || !uuid.test(body.browser)) return fail(400);
      const write = path === "/vote";
      const ids = write ? [body.id] : body.ids;
      if (!Array.isArray(ids) || !ids.length || ids.length > 100 ||
          !ids.every(id => published.has(id)) || new Set(ids).size !== ids.length ||
          (write && typeof body.voted !== "boolean")) return fail(400);

      const voter = await digest(body.browser);
      const limiter = write ? env.WRITES : env.READS;
      if (!(await limiter.limit({ key: voter })).success) return fail(429);
      const rows = await feedback(env.DB, ids, voter, write ? body.voted : undefined);
      return Response.json(rows, { headers });
    } catch {
      return fail(503);
    }
  },
};
