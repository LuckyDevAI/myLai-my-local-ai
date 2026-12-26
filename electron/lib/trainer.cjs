// Requests to the training service. The service key (Authorization: Bearer) and the Hugging Face
// token are added here, in the main process, and only on an encrypted (https) or local (loopback)
// connection: never in clear text over a network. /health needs no key and never gets one.
const LOOPBACK = new Set(["127.0.0.1", "localhost", "[::1]", "::1"]);

/** { ok, url, secure } for a trainer base URL: http(s) only; secure = https or loopback. */
function checkBase(base) {
  let url;
  try {
    url = new URL(String(base || "").trim());
  } catch {
    return { ok: false, reason: "invalid-url" };
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return { ok: false, reason: "invalid-url" };
  const secure = url.protocol === "https:" || LOOPBACK.has(url.hostname);
  return { ok: true, url, secure };
}

async function trainerRequest({ base, method = "GET", path = "/", body, token, key }) {
  const checked = checkBase(base);
  if (!checked.ok) throw new Error("invalid-url");
  if (!["GET", "POST", "DELETE"].includes(method)) throw new Error("invalid-method");
  // DELETE erases a job's files on the service: only /train/{id}, /train/{id}/data (keeps the adapter) and /compare/{id}.
  const allowed = method === "DELETE" ? /^\/(train\/[A-Za-z0-9_-]+(\/data)?|compare\/[A-Za-z0-9_-]+)$/ : /^\/(train|compare)(\/[A-Za-z0-9_-]+(\/stop)?)?$/;
  if (!allowed.test(path) && !(path === "/health" && method === "GET")) throw new Error("invalid-path");
  if (path === "/health") key = null;
  if (key && !checked.secure) throw new Error("insecure-key");
  if (token && !checked.secure) throw new Error("insecure-token");
  const headers = { accept: "application/json" };
  if (key) headers["authorization"] = "Bearer " + key;
  if (body !== undefined) headers["content-type"] = "application/json";
  if (token) headers["x-hf-token"] = token;
  const res = await fetch(checked.url.origin + checked.url.pathname.replace(/\/+$/, "") + path, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
    redirect: "error", // a redirect could carry the key or the token to another address
    signal: AbortSignal.timeout(30000),
  });
  const text = await res.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = null;
  }
  return { ok: res.ok, status: res.status, data };
}

module.exports = { checkBase, trainerRequest };
