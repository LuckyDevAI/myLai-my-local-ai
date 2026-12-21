/**
 * Where the Hugging Face token may travel: only on an encrypted connection (https) or to this
 * same computer (loopback). Over plain http to another machine it would cross the network in
 * clear text, so it is never sent there.
 */
const LOOPBACK = new Set(["127.0.0.1", "localhost", "[::1]", "::1"]);

export type BaseCheck = { ok: false } | { ok: true; origin: string; secure: boolean };

export function checkTrainerBase(base: string): BaseCheck {
  let url: URL;
  try {
    url = new URL(base.trim());
  } catch {
    return { ok: false };
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return { ok: false };
  return { ok: true, origin: url.origin + url.pathname.replace(/\/+$/, ""), secure: url.protocol === "https:" || LOOPBACK.has(url.hostname) };
}

export const canSendToken = (base: string) => {
  const checked = checkTrainerBase(base);
  return checked.ok && checked.secure;
};
