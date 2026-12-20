import { describe, expect, it, vi } from "vitest";
import { generateWorkerJs } from "../dist/core/generateWorker.js";
import type { RenderShieldConfig } from "../dist/types.js";

const cfg = {
  worker: {
    enabled: true,
    spaOrigin: "https://example.com",
    rewriteRouteBases: ["/blog/"],
    botUserAgentPatterns: ["Googlebot"],
    debugHeaders: true,
  },
} as RenderShieldConfig;

function workerWith(fetchOrigin: typeof fetch) {
  // Evaluate the generated module with an isolated origin stub. Only the
  // module export is adapted; the generated fetch handler executes unchanged.
  const generated = generateWorkerJs(cfg);
  const evaluate = new Function("fetch", generated.replace("export default {", "return {"));
  return evaluate(fetchOrigin) as { fetch(request: Request): Promise<Response> };
}

function request(method: string, bot = true, path = "/blog/post?x=1") {
  return new Request("https://example.com" + path, {
    method,
    headers: { "User-Agent": bot ? "Googlebot" : "Browser" },
    ...(method === "POST" ? { body: "payload" } : {}),
  });
}

describe("generated Worker HTTP behavior", () => {
  it.each(["GET", "HEAD"])("rewrites bot %s with the original method and query", async (method) => {
    const origin = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) =>
      new Response("static HTML", { headers: { "Content-Type": "text/html", "X-Origin": "preserved" } }));
    const res = await workerWith(origin).fetch(request(method));
    expect(origin).toHaveBeenCalledTimes(1);
    expect(origin).toHaveBeenCalledWith("https://example.com/blog/post/index.html?x=1", {
      method,
      headers: expect.any(Headers),
    });
    const headers = origin.mock.calls[0][1]?.headers as Headers;
    expect(headers.get("Accept")).toBe("text/html");
    expect(headers.get("User-Agent")).toBe("Googlebot");
    expect(res.status).toBe(200);
    expect(res.headers.get("x-rendershield")).toBe("bot-hit");
    expect(res.headers.get("X-Origin")).toBe("preserved");
    expect(res.headers.get("X-Final-Path")).toBe("/blog/post/index.html");
    expect(await res.text()).toBe(method === "HEAD" ? "" : "static HTML");
    if (method === "HEAD") expect(res.body).toBeNull();
  });

  it.each(["GET", "HEAD"])("falls back with the same %s method and original path", async (method) => {
    const origin = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(new Response(null, { status: 404 }))
      .mockResolvedValueOnce(new Response("SPA", { status: 200, headers: { "X-Origin": "fallback" } }));
    const res = await workerWith(origin).fetch(request(method));
    expect(origin).toHaveBeenCalledTimes(2);
    expect(origin).toHaveBeenNthCalledWith(1, "https://example.com/blog/post/index.html?x=1", expect.objectContaining({ method }));
    expect(origin).toHaveBeenNthCalledWith(2, "https://example.com/blog/post?x=1", expect.objectContaining({ method }));
    expect(res.status).toBe(200);
    expect(res.headers.get("x-rendershield")).toBe("bot-fallback");
    expect(res.headers.get("X-Origin")).toBe("fallback");
    expect(res.headers.get("X-Prerender-Fallback")).toBe("true");
    expect(await res.text()).toBe(method === "HEAD" ? "" : "SPA");
    if (method === "HEAD") expect(res.body).toBeNull();
  });

  it.each([
    ["GET", false, "/blog/post?x=1"],
    ["HEAD", false, "/blog/post?x=1"],
    ["GET", true, "/other?x=1"],
    ["POST", true, "/blog/post?x=1"],
  ] as const)("passes through %s (bot=%s) %s using the original Request", async (method, bot, path) => {
    const incoming = request(method, bot, path);
    const origin = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) =>
      new Response("normal response", { status: 202, headers: { "X-Origin": "normal" } }));
    const res = await workerWith(origin).fetch(incoming);
    expect(origin).toHaveBeenCalledTimes(1);
    expect(origin.mock.calls[0]).toHaveLength(1);
    expect(origin.mock.calls[0][0]).toBe(incoming);
    expect(res.status).toBe(202);
    expect(res.headers.get("x-rendershield")).toBe("pass-through");
    expect(res.headers.get("X-Origin")).toBe("normal");
    expect(await res.text()).toBe(method === "HEAD" ? "" : "normal response");
    if (method === "POST") expect(await incoming.text()).toBe("payload");
  });

  it.each([
    ["GET", true],
    ["HEAD", true],
    ["GET", false],
    ["HEAD", false],
  ] as const)("reports origin exceptions consistently for %s (bot=%s)", async (method, bot) => {
    const origin = vi.fn<typeof fetch>().mockRejectedValue(new Error("origin unavailable"));
    const res = await workerWith(origin).fetch(request(method, bot));
    expect(res.status).toBe(500);
    expect(res.headers.get("x-rendershield")).toBe("error");
    expect(res.headers.get("Content-Type")).toBe("text/plain; charset=utf-8");
    expect(await res.text()).toBe(method === "HEAD" ? "" : "Service temporarily unavailable.");
    if (method === "HEAD") expect(res.body).toBeNull();
  });

  it("reports errors during fallback without marking them as a bot hit", async () => {
    const origin = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(new Response(null, { status: 404 }))
      .mockRejectedValueOnce(new Error("fallback unavailable"));
    const res = await workerWith(origin).fetch(request("GET"));
    expect(origin).toHaveBeenCalledTimes(2);
    expect(res.status).toBe(500);
    expect(res.headers.get("x-rendershield")).toBe("error");
  });
});
