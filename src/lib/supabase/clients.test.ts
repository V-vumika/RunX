import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CookieMethodsServer } from "@supabase/ssr";
import { NextRequest } from "next/server";
const mocks = vi.hoisted(() => ({ browser: vi.fn(), server: vi.fn(), getUser: vi.fn(), getAll: vi.fn(), set: vi.fn() }));
vi.mock("@supabase/ssr", () => ({ createBrowserClient: mocks.browser, createServerClient: mocks.server }));
vi.mock("next/headers", () => ({ cookies: async () => ({ getAll: mocks.getAll, set: mocks.set }) }));
import { createClient as browserClient } from "./client";
import { createClient as serverClient } from "./server";
import { proxy } from "@/proxy";

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://project.supabase.co");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "public-anon-key");
  mocks.browser.mockReturnValue({ browser: true });
  mocks.server.mockReturnValue({ auth: { getUser: mocks.getUser } });
  mocks.getUser.mockResolvedValue({ data: { user: null }, error: null });
  mocks.getAll.mockReturnValue([{ name: "session", value: "old" }]);
});
afterEach(() => vi.unstubAllEnvs());

describe("Supabase SSR clients", () => {
  it("uses only the requested public URL/key and delegates browser singleton storage to SSR", () => {
    expect(browserClient()).toEqual({ browser: true });
    expect(mocks.browser).toHaveBeenCalledWith("https://project.supabase.co", "public-anon-key");
  });
  it("degrades safely without valid public configuration", async () => {
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "");
    expect(browserClient()).toBeNull();
    expect(await serverClient()).toBeNull();
    expect(mocks.server).not.toHaveBeenCalled();
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "not-a-url");
    expect(browserClient()).toBeNull();
  });
  it("creates a new request client with awaited cookies and persists all cookie chunks", async () => {
    await serverClient();
    await serverClient();
    expect(mocks.server).toHaveBeenCalledTimes(2);
    const adapter: CookieMethodsServer = mocks.server.mock.calls[0][2].cookies;
    expect(adapter.getAll!()).toEqual([{ name: "session", value: "old" }]);
    await adapter.setAll!([
      { name: "session.0", value: "new-0", options: { path: "/", sameSite: "lax" } },
      { name: "session.1", value: "new-1", options: { path: "/" } },
    ], {});
    expect(mocks.set.mock.calls).toEqual([
      ["session.0", "new-0", { path: "/", sameSite: "lax" }], ["session.1", "new-1", { path: "/" }],
    ]);
    mocks.set.mockImplementation(() => { throw new Error("Server Component cookies are read-only"); });
    expect(() => adapter.setAll!([{ name: "session", value: "x", options: {} }], {})).not.toThrow();
  });
  it("refreshes verified auth into both request and response, retaining cookies across writes", async () => {
    mocks.getUser.mockImplementation(async () => {
      const adapter: CookieMethodsServer = mocks.server.mock.calls[0][2].cookies;
      await adapter.setAll!([{ name: "session.0", value: "new-0", options: { path: "/" } }], { "Cache-Control": "no-store", Pragma: "no-cache", Expires: "0" });
      await adapter.setAll!([{ name: "session.1", value: "new-1", options: { path: "/" } }], {});
      return { data: { user: { id: "verified" } }, error: null };
    });
    const request = new NextRequest("https://runx.test/app");
    const response = await proxy(request);
    expect(mocks.getUser).toHaveBeenCalledOnce();
    for (const part of [0, 1]) {
      expect(request.cookies.get(`session.${part}`)?.value).toBe(`new-${part}`);
      expect(response.cookies.get(`session.${part}`)?.value).toBe(`new-${part}`);
    }
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(response.headers.get("pragma")).toBe("no-cache");
    expect(response.headers.get("expires")).toBe("0");
  });
  it("keeps the local editor available during auth outages or absent configuration", async () => {
    mocks.getUser.mockRejectedValue(new Error("network offline"));
    expect((await proxy(new NextRequest("https://runx.test/app"))).status).toBe(200);
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "");
    expect((await proxy(new NextRequest("https://runx.test/app"))).status).toBe(200);
  });
});
