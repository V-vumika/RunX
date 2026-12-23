import { beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ createClient: vi.fn(), exchange: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: mocks.createClient }));
import { GET } from "./route";

beforeEach(() => {
  vi.resetAllMocks();
  mocks.createClient.mockResolvedValue({ auth: { exchangeCodeForSession: mocks.exchange } });
  mocks.exchange.mockResolvedValue({ error: null });
});
describe("OAuth callback", () => {
  it("exchanges the code and redirects with no code/hash in the destination", async () => {
    const response = await GET(new Request("https://runx.test/auth/callback?code=PRIVATE_CODE&next=%2Fapp%2Fsaved"));
    expect(mocks.exchange).toHaveBeenCalledWith("PRIVATE_CODE");
    expect(response.status).toBe(303);
    expect(response.headers.get("location")).toBe("https://runx.test/app/saved");
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(response.headers.get("referrer-policy")).toBe("no-referrer");
  });
  it("ignores external return destinations and forwarded hosts", async () => {
    const response = await GET(new Request("https://runx.test/auth/callback?code=CODE&next=https%3A%2F%2Fevil.test", { headers: { "x-forwarded-host": "evil.test" } }));
    expect(response.headers.get("location")).toBe("https://runx.test/app");
  });
  it.each(["", "?error=access_denied&error_description=PRIVATE_CODE", "?code=CODE&error=access_denied"])("handles cancelled/missing code without forwarding details: %s", async (query) => {
    const response = await GET(new Request(`https://runx.test/auth/callback${query}`));
    expect(response.headers.get("location")).toBe("https://runx.test/app?auth_error=oauth_failed");
    expect(mocks.exchange).not.toHaveBeenCalled();
  });
  it("handles exchange errors, missing configuration and transport exceptions", async () => {
    mocks.exchange.mockResolvedValueOnce({ error: { message: "PRIVATE_CODE" } });
    mocks.createClient.mockResolvedValueOnce(null);
    const url = new Request("https://runx.test/auth/callback?code=CODE");
    expect((await GET(url)).headers.get("location")).toContain("auth_error=oauth_failed");
    expect((await GET(url)).headers.get("location")).toContain("auth_error=oauth_failed");
    mocks.exchange.mockRejectedValue(new Error("PRIVATE_CODE"));
    expect((await GET(url)).headers.get("location")).toContain("auth_error=oauth_failed");
  });
});
