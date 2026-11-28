import type { AxiosResponse } from "axios";
const baseUrl = import.meta.env.VITE_API_URL ?? "http://localhost:4000/api/v1";
export const API_TIMEOUT_MS = 30_000;

export type Session = {
  user: { id: string; name: string; email: string; role: string; tenantId: string };
  tenant: { id: string; name: string; slug: string };
  csrfToken: string;
};

let csrfToken: string | undefined;
let sessionEpoch = 0;

export class ApiError extends Error {
  constructor(public readonly status: number, message: string, public readonly code?: string) { super(message); }
}

export function setActiveSession(session: Session | null): void {
  sessionEpoch++;
  csrfToken = session?.csrfToken;
}

export function clearActiveSession(): void {
  sessionEpoch++;
  csrfToken = undefined;
}

// Axios is the application HTTP client; fetch adapter retains native FormData/Blob support.
// NOVO uses a memory-only synchronizer token, not a cookie-derived Axios XSRF token.
function createTransport() {
  return import("axios").then(({default: axios, AxiosHeaders}) => ({axios, AxiosHeaders, client: axios.create({
    adapter: "fetch", withCredentials: true, withXSRFToken: false, timeout: API_TIMEOUT_MS,
    allowAbsoluteUrls: false, validateStatus: () => true,
    transformRequest: [(data) => data], transformResponse: [(data) => data],
    env: {fetch: (input, init) => globalThis.fetch(input, init)},
  })}));
}
let transport: ReturnType<typeof createTransport> | undefined;
function apiUrl(path: string): string {
  if (!path.startsWith("/") || path.startsWith("//") || /[\\\u0000-\u0020]/.test(path)) throw new ApiError(400, "Jalur API tidak valid.", "INVALID_API_PATH");
  const base = new URL(baseUrl, typeof window !== "undefined" ? window.location.origin : "http://localhost");
  const target = new URL(base.href.replace(/\/$/, "") + path);
  if (!["http:", "https:"].includes(base.protocol) || base.username || base.password || target.origin !== base.origin || !target.pathname.startsWith(base.pathname.replace(/\/$/, "") + "/") || target.hash) throw new ApiError(400, "Tujuan API tidak valid.", "INVALID_API_PATH");
  return target.href;
}
function sessionExpired(epoch: number) {
  if (epoch !== sessionEpoch) return;
  clearActiveSession();
  if (typeof window !== "undefined") window.dispatchEvent(new Event("novo:unauthenticated"));
}
async function send(path: string, options: RequestInit, blob: boolean): Promise<AxiosResponse> {
  const url = apiUrl(path), epoch = sessionEpoch, headers = new Headers(options.headers);
  const method = (options.method ?? "GET").toUpperCase();
  const multipart = typeof FormData !== "undefined" && options.body instanceof FormData;
  if (multipart) headers.delete("content-type");
  else if (options.body !== undefined && !headers.has("content-type")) headers.set("content-type", "application/json");
  headers.delete("x-novo-csrf");
  if (["POST", "PUT", "PATCH", "DELETE"].includes(method) && csrfToken) headers.set("x-novo-csrf", csrfToken);
  const {client, axios, AxiosHeaders} = await (transport ??= createTransport()).catch(() => {
    throw new ApiError(0, "Client layanan belum dapat dimuat. Muat ulang halaman.", "CLIENT_UNAVAILABLE");
  });
  const axiosHeaders = new AxiosHeaders(Object.fromEntries(headers.entries()));
  if (!headers.has("content-type")) axiosHeaders.setContentType(false);
  let response: AxiosResponse;
  try {
    response = await client.request({url, method, data: options.body, headers: axiosHeaders,
      signal: options.signal ?? undefined, responseType: blob ? "blob" : "text",
      fetchOptions: {cache: options.cache, mode: options.mode, redirect: "error"},
    });
  } catch (error) {
    if (options.signal?.aborted || axios.isCancel(error)) throw new DOMException("Permintaan dibatalkan.", "AbortError");
    if (axios.isAxiosError(error) && ["ETIMEDOUT", "ECONNABORTED"].includes(error.code ?? "")) throw new ApiError(0, "Waktu tunggu habis. Status transaksi belum pasti; periksa histori sebelum mencoba lagi.", "REQUEST_TIMEOUT");
    throw new ApiError(0, "Layanan tidak dapat dihubungi. Coba lagi.", "NETWORK_ERROR");
  }
  if (response.status < 200 || response.status >= 300) {
    if (response.status === 401) sessionExpired(epoch);
    const raw = response.data instanceof Blob ? await response.data.text() : response.data;
    let body: {error?: {message?: unknown; code?: unknown}} | undefined;
    try {body = JSON.parse(String(raw));} catch { /* Never display raw HTML or transport internals. */ }
    throw new ApiError(response.status, typeof body?.error?.message === "string" ? body.error.message : "Request failed.", typeof body?.error?.code === "string" ? body.error.code : undefined);
  }
  return response;
}
export async function api<T>(path: string, options: RequestInit = {}): Promise<T> {
  const response = await send(path, options, false);
  if (response.status === 204) return undefined as T;
  try {return JSON.parse(String(response.data)) as T;}
  catch {throw new ApiError(502, "Respons layanan tidak valid.", "INVALID_RESPONSE");}
}
export async function downloadApiFile(path: string): Promise<Blob> {
  return (await send(path, {}, true)).data as Blob;
}
