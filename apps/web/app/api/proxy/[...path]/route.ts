import type { NextRequest } from "next/server";

/**
 * Same-origin proxy to the Twiggy Commerce API + MCP server.
 * Set API_URL on the web host (default http://localhost:4000). This keeps the
 * browser on one origin and streams SSE (chat, order tracking) without buffering.
 */
const API_URL = (process.env.API_URL || "http://localhost:4000").replace(/\/$/, "");

export const dynamic = "force-dynamic";

async function handler(req: NextRequest, ctx: { params: Promise<{ path: string[] }> }) {
  const { path } = await ctx.params;
  const search = new URL(req.url).search;
  const target = `${API_URL}/${path.join("/")}${search}`;

  const headers = new Headers();
  for (const name of ["authorization", "content-type", "accept", "mcp-session-id", "x-api-key"]) {
    const value = req.headers.get(name);
    if (value) headers.set(name, value);
  }

  let upstream: Response;
  try {
    upstream = await fetch(target, {
      method: req.method,
      headers,
      body: ["GET", "HEAD"].includes(req.method) ? undefined : await req.arrayBuffer(),
      cache: "no-store",
      redirect: "manual",
    });
  } catch {
    return Response.json(
      { error: { code: "API_UNREACHABLE", message: `Could not reach the Twiggy API at ${API_URL}.` } },
      { status: 502 }
    );
  }

  const outHeaders = new Headers();
  for (const name of ["content-type", "cache-control", "mcp-session-id", "location"]) {
    const value = upstream.headers.get(name);
    if (value) outHeaders.set(name, value);
  }
  if ((upstream.headers.get("content-type") || "").includes("text/event-stream")) {
    outHeaders.set("x-accel-buffering", "no");
    outHeaders.set("content-encoding", "identity");
  }
  return new Response(upstream.body, { status: upstream.status, headers: outHeaders });
}

export { handler as GET, handler as POST, handler as PUT, handler as PATCH, handler as DELETE };
