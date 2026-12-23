import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ createClient: vi.fn(), getUser: vi.fn(), from: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: mocks.createClient }));
import { GET, POST } from "./route";

const owner = "10000000-0000-4000-8000-000000000001";
const id = "20000000-0000-4000-8000-000000000002";
const run = { title: "Practice", language: "python", code: "print('PRIVATE_CODE')", stdin: "PRIVATE_STDIN", inputs: {} };
const request = (body: unknown = run, origin = "https://runx.test") => new Request("https://runx.test/api/saved-runs", {
  method: "POST", headers: { Origin: origin, "Content-Type": "application/json" }, body: JSON.stringify(body),
});
function query(result: { data: unknown; error: unknown }) {
  const builder = {
    select: vi.fn(), eq: vi.fn(), order: vi.fn(), limit: vi.fn(), maybeSingle: vi.fn(), insert: vi.fn(), single: vi.fn(),
  };
  builder.select.mockReturnValue(builder);
  builder.eq.mockReturnValue(builder);
  builder.order.mockReturnValue(builder);
  builder.insert.mockReturnValue(builder);
  builder.limit.mockResolvedValue(result);
  builder.maybeSingle.mockResolvedValue(result);
  builder.single.mockResolvedValue(result);
  mocks.from.mockReturnValue(builder);
  return builder;
}
beforeEach(() => {
  vi.resetAllMocks();
  mocks.createClient.mockResolvedValue({ auth: { getUser: mocks.getUser }, from: mocks.from });
  mocks.getUser.mockResolvedValue({ data: { user: { id: owner } }, error: null });
});

describe("saved runs API authorization", () => {
  it("fails closed without configuration or a verified user", async () => {
    mocks.createClient.mockResolvedValueOnce(null);
    expect((await GET(new Request("https://runx.test/api/saved-runs"))).status).toBe(503);
    mocks.getUser.mockResolvedValue({ data: { user: null }, error: { message: "PRIVATE_AUTH" } });
    expect((await GET(new Request("https://runx.test/api/saved-runs"))).status).toBe(401);
    expect((await POST(request())).status).toBe(401);
    expect(mocks.from).not.toHaveBeenCalled();
  });
  it("lists only the verified owner, with bounded metadata and no shared caching", async () => {
    const builder = query({ data: [], error: null });
    const response = await GET(new Request("https://runx.test/api/saved-runs?user_id=forged"));
    expect(response.status).toBe(200);
    expect(mocks.getUser).toHaveBeenCalledOnce();
    expect(builder.eq).toHaveBeenCalledWith("user_id", owner);
    expect(builder.select).toHaveBeenCalledWith("id,title,language,created_at");
    expect(builder.limit).toHaveBeenCalledWith(50);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(response.headers.get("vary")).toBe("Cookie");
  });
  it("scopes individual loads to both owner and ID, hiding others with 404", async () => {
    const builder = query({ data: null, error: null });
    const response = await GET(new Request(`https://runx.test/api/saved-runs?id=${id}`));
    expect(response.status).toBe(404);
    expect(builder.eq.mock.calls).toEqual([["user_id", owner], ["id", id]]);
    expect(builder.select).toHaveBeenCalledWith("id,user_id,title,language,code,stdin,inputs,created_at");
    expect((await GET(new Request("https://runx.test/api/saved-runs?id=forged"))).status).toBe(400);
  });
  it("inserts the verified owner instead of trusting any client user_id", async () => {
    const builder = query({ data: { id }, error: null });
    const response = await POST(request({ ...run, user_id: "forged", stdout: "PRIVATE_OUTPUT", error: "PRIVATE_ERROR" }));
    expect(response.status).toBe(201);
    expect(builder.insert).toHaveBeenCalledWith({ ...run, user_id: owner });
    expect(builder.select).toHaveBeenCalledWith("id,title,language,created_at");
  });
  it("rejects cross-site writes, missing origins, wrong content types and invalid data", async () => {
    expect((await POST(request(run, "https://evil.test"))).status).toBe(403);
    expect((await POST(new Request("https://runx.test/api/saved-runs", { method: "POST", body: "{}" }))).status).toBe(403);
    expect((await POST(new Request("https://runx.test/api/saved-runs", { method: "POST", headers: { Origin: "https://runx.test" }, body: "{}" }))).status).toBe(415);
    expect((await POST(request({ ...run, code: "" }))).status).toBe(400);
    expect(mocks.from).not.toHaveBeenCalled();
  });
  it("does not reflect database or auth exception messages containing data", async () => {
    query({ data: null, error: { message: "PRIVATE_CODE" } });
    const response = await POST(request());
    expect(response.status).toBe(500);
    expect(await response.text()).not.toContain("PRIVATE");
    mocks.getUser.mockRejectedValue(new Error("PRIVATE_TOKEN"));
    const failure = await GET(new Request("https://runx.test/api/saved-runs"));
    expect(failure.status).toBe(503);
    expect(await failure.text()).not.toContain("PRIVATE");
  });
});
