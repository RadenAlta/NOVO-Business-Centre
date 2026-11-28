import { afterEach, describe, expect, it, vi } from "vitest";
import { api, clearActiveSession, setActiveSession, downloadApiFile, API_TIMEOUT_MS, type Session } from "./api.js";

const session: Session = {
  user: { id: "user-1", name: "Nia", email: "nia@example.test", role: "ADMIN", tenantId: "tenant-1" },
  tenant: { id: "tenant-1", name: "NOVO Test", slug: "novo-test" },
  csrfToken: "csrf-test-token",
};

describe("web API client", () => {
  afterEach(() => {
    vi.useRealTimers();
    clearActiveSession();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("uses credentialed cookies and memory-only CSRF, never an authorization bearer", async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ id: "product-1", name: "Snack Box" }), { status: 200, headers: { "content-type": "application/json" } }));
    vi.stubGlobal("fetch", fetchMock);
    setActiveSession(session);

    await expect(api<{ id: string; name: string }>("/products", { method: "POST", body: JSON.stringify({ sku: "SNACK-01" }), headers: { "x-request-id": "request-1" } })).resolves.toEqual({ id: "product-1", name: "Snack Box" });

    const sent = fetchMock.mock.calls[0]![0] as Request;
    expect(sent.url).toBe("http://localhost:4000/api/v1/products");
    expect(sent.credentials).toBe("include");
    expect(sent.method).toBe("POST");
    expect(Object.fromEntries(sent.headers.entries())).toMatchObject({"content-type":"application/json","x-novo-csrf":"csrf-test-token","x-request-id":"request-1"});
    expect(sent.headers.has("authorization")).toBe(false);
    expect(await sent.clone().text()).toBe(JSON.stringify({sku:"SNACK-01"}));
  });

  it("keeps multipart boundaries intact while still sending CSRF", async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ id: "attachment-1" }), { status: 200, headers: { "content-type": "application/json" } }));
    vi.stubGlobal("fetch", fetchMock);
    setActiveSession(session);
    const form = new FormData();
    form.append("entityType", "Receipt");

    await api("/attachments", { method: "POST", body: form });

    const sent=fetchMock.mock.calls[0]![0] as Request;
    expect(sent.credentials).toBe("include");
    expect(sent.headers.get("x-novo-csrf")).toBe("csrf-test-token");
    expect(sent.headers.get("content-type")).toMatch(/^multipart\/form-data; boundary=/);
    expect((await sent.clone().formData()).get("entityType")).toBe("Receipt");
  });

  it("returns undefined for an accepted no-content response", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(null, { status: 204 })));
    await expect(api<void>("/auth/logout", { method: "POST" })).resolves.toBeUndefined();
  });

  it("clears the in-memory CSRF value after a 401 response", async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ error: { code: "UNAUTHENTICATED", message: "Session expired." } }), { status: 401, headers: { "content-type": "application/json" } }))
      .mockResolvedValueOnce(new Response(null, { status: 204 }));
    vi.stubGlobal("fetch", fetchMock);
    setActiveSession(session);

    await expect(api("/products", { method: "POST", body: "{}" })).rejects.toMatchObject({ status: 401 });
    await api<void>("/auth/logout", { method: "POST" });

    const firstRequest=fetchMock.mock.calls[0]![0] as Request;
    const secondRequest=fetchMock.mock.calls[1]![0] as Request;
    expect(firstRequest.headers.get("x-novo-csrf")).toBe("csrf-test-token");
    expect(secondRequest.method).toBe("POST");
    expect(secondRequest.credentials).toBe("include");
    expect(secondRequest.headers.has("x-novo-csrf")).toBe(false);
    expect(secondRequest.headers.has("content-type")).toBe(false);
  });
  it("preserves API error status, code, and message", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(JSON.stringify({ error: { code: "INSUFFICIENT_STOCK", message: "Stock is unavailable." } }), { status: 409, headers: { "content-type": "application/json" } })));
    await expect(api("/sales")).rejects.toMatchObject({ name: "Error", status: 409, code: "INSUFFICIENT_STOCK", message: "Stock is unavailable." });
  });

  it("downloads a private Blob through Axios credentials without CSRF/bearer on GET",async()=>{
    const mock=vi.fn().mockResolvedValue(new Response("synthetic private file",{headers:{"content-type":"application/pdf"}}));vi.stubGlobal("fetch",mock);setActiveSession(session);
    const blob=await downloadApiFile("/attachments/synthetic/download");expect(blob).toBeInstanceOf(Blob);expect(await blob.text()).toBe("synthetic private file");
    const sent=mock.mock.calls[0]![0] as Request;expect(sent.credentials).toBe("include");expect(sent.method).toBe("GET");expect(sent.headers.has("authorization")).toBe(false);expect(sent.headers.has("x-novo-csrf")).toBe(false);
  });
  it("parses HTTP errors from Blob downloads and clears expired session",async()=>{
    const mock=vi.fn().mockResolvedValueOnce(new Response(JSON.stringify({error:{code:"UNAUTHENTICATED",message:"Session expired"}}),{status:401})).mockResolvedValueOnce(new Response(null,{status:204}));vi.stubGlobal("fetch",mock);setActiveSession(session);
    await expect(downloadApiFile("/attachments/synthetic/download")).rejects.toMatchObject({status:401,code:"UNAUTHENTICATED"});await api("/auth/logout",{method:"POST"});expect((mock.mock.calls[1]![0] as Request).headers.has("x-novo-csrf")).toBe(false);
  });
  it.each(["https://foreign.example/steal","//foreign.example/steal","/../outside","/%2e%2e/outside","/foo\\bar","/safe#fragment"])("rejects API escape before sending cookies/token: %s",async path=>{
    const mock=vi.fn();vi.stubGlobal("fetch",mock);setActiveSession(session);await expect(api(path,{method:"POST"})).rejects.toMatchObject({code:"INVALID_API_PATH"});expect(mock).not.toHaveBeenCalled();
  });
  it("rejects HTTP redirects so custom CSRF headers cannot follow another destination",async()=>{
    const mock=vi.fn().mockResolvedValue(new Response("redirect",{status:302}));vi.stubGlobal("fetch",mock);setActiveSession(session);await expect(api("/sales",{method:"POST"})).rejects.toMatchObject({status:302});expect((mock.mock.calls[0]![0] as Request).redirect).toBe("error");expect(mock).toHaveBeenCalledOnce();
  });
  it("hides network internals and never retries a failed mutation",async()=>{
    const mock=vi.fn().mockRejectedValue(new TypeError("private URL should not appear"));vi.stubGlobal("fetch",mock);await expect(api("/sales",{method:"POST"})).rejects.toMatchObject({status:0,code:"NETWORK_ERROR"});expect(mock).toHaveBeenCalledOnce();
  });
  it("rejects malformed success JSON instead of returning a fake typed result",async()=>{
    vi.stubGlobal("fetch",vi.fn().mockResolvedValue(new Response("<html>wrong server</html>")));await expect(api("/products")).rejects.toMatchObject({status:502,code:"INVALID_RESPONSE"});
  });
  it("keeps HTTP status when an error body is not JSON",async()=>{
    vi.stubGlobal("fetch",vi.fn().mockResolvedValue(new Response("<html>internal path</html>",{status:503})));await expect(api("/products")).rejects.toMatchObject({status:503,message:"Request failed."});
  });
  it("forwards cancellation with AbortError without clearing the session",async()=>{
    const controller=new AbortController();controller.abort();const mock=vi.fn().mockResolvedValue(new Response(null,{status:204}));vi.stubGlobal("fetch",mock);setActiveSession(session);await expect(api("/products",{signal:controller.signal})).rejects.toMatchObject({name:"AbortError"});await api("/sales",{method:"POST"});expect((mock.mock.calls.at(-1)![0] as Request).headers.get("x-novo-csrf")).toBe("csrf-test-token");
  });
  it("late401 from an old request cannot invalidate a new login",async()=>{
    let complete!:(r:Response)=>void;const mock=vi.fn().mockImplementationOnce(()=>new Promise<Response>(resolve=>{complete=resolve;})).mockResolvedValue(new Response(null,{status:204}));vi.stubGlobal("fetch",mock);setActiveSession(session);const old=api("/products");await vi.waitFor(()=>expect(mock).toHaveBeenCalledOnce());setActiveSession({...session,csrfToken:"new-session-csrf"});complete(new Response("{}",{status:401}));await expect(old).rejects.toMatchObject({status:401});await api("/sales",{method:"POST"});expect((mock.mock.calls[1]![0] as Request).headers.get("x-novo-csrf")).toBe("new-session-csrf");
  });
  it("applies the Axios timeout, never retries a mutation and retains the session",async()=>{
    const mock=vi.fn().mockImplementation((req:Request)=>req.url.endsWith("/slow-timeout")?new Promise((_resolve,reject)=>req.signal.addEventListener("abort",()=>reject(req.signal.reason),{once:true})):Promise.resolve(new Response(null,{status:204})));
    vi.stubGlobal("fetch",mock);setActiveSession(session);
    await api("/warmup");mock.mockClear();vi.useFakeTimers();
    const pending=expect(api("/slow-timeout",{method:"POST",body:"{}"})).rejects.toMatchObject({status:0,code:"REQUEST_TIMEOUT"});
    await vi.advanceTimersByTimeAsync(API_TIMEOUT_MS+1);await pending;expect(mock).toHaveBeenCalledOnce();
    await api("/auth/logout",{method:"POST"});expect((mock.mock.calls[1]![0] as Request).headers.get("x-novo-csrf")).toBe("csrf-test-token");
  });

});
