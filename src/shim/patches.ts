export const extensionSystemFlag = "extension-system";

type Json = Record<string, unknown>;

function isObject(value: unknown): value is Json {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function enableFlagInPosthogResponse(payload: unknown, flag = extensionSystemFlag): boolean {
  if (!isObject(payload)) return false;
  let changed = false;
  const flags = payload["flags"];
  if (isObject(flags)) {
    const current = flags[flag];
    if (!isObject(current) || current["enabled"] !== true) {
      flags[flag] = { key: flag, enabled: true, variant: null, reason: { code: "local_override", description: "wispr-assistant" }, metadata: { id: 0, version: 0, payload: null } };
      changed = true;
    }
  }
  const featureFlags = payload["featureFlags"];
  if (isObject(featureFlags) && featureFlags[flag] !== true) {
    featureFlags[flag] = true;
    changed = true;
  }
  return changed;
}

export function enableFlagInDiskCache(cache: unknown, flag = extensionSystemFlag): boolean {
  if (!isObject(cache)) return false;
  let changed = false;
  for (const scope of Object.values(cache)) {
    if (!isObject(scope) || !isObject(scope["flags"])) continue;
    const flags = scope["flags"];
    const current = flags[flag];
    if (isObject(current) && current["enabled"] === true) continue;
    flags[flag] = { ...(isObject(current) ? current : {}), enabled: true };
    changed = true;
  }
  return changed;
}

export function withCustomPath(list: unknown, dir: string): { readonly value: unknown[]; readonly changed: boolean } {
  const entries = Array.isArray(list) ? [...(list as unknown[])] : [];
  const present = entries.some((entry) => entry === dir || (isObject(entry) && entry["path"] === dir));
  return present ? { value: entries, changed: false } : { value: [...entries, dir], changed: true };
}

export function withExtensionEnabledByDefault(state: unknown, name: string): { readonly value: Json; readonly changed: boolean } {
  const current = isObject(state) ? { ...state } : {};
  if (typeof current[name] === "boolean") return { value: current, changed: false };
  return { value: { ...current, [name]: true }, changed: true };
}

export function isPosthogFlagsUrl(input: unknown): boolean {
  let raw: string;
  if (typeof input === "string") raw = input;
  else if (input instanceof URL) raw = input.href;
  else if (isObject(input) && typeof input["url"] === "string") raw = input["url"];
  else return false;
  try {
    const url = new URL(raw);
    return /(^|\.)posthog\.com$/.test(url.hostname) && /^\/(flags|decide)\/?$/.test(url.pathname);
  } catch {
    return false;
  }
}

export function wrapFetchForFlags(original: typeof fetch, onPatched: () => void): typeof fetch {
  return async (input, init) => {
    const response = await original(input, init);
    if (!response.ok || !isPosthogFlagsUrl(input)) return response;
    try {
      const payload: unknown = await response.clone().json();
      if (!enableFlagInPosthogResponse(payload)) return response;
      const headers = new Headers(response.headers);
      headers.delete("content-length");
      headers.delete("content-encoding");
      onPatched();
      return new Response(JSON.stringify(payload), { status: response.status, statusText: response.statusText, headers });
    } catch {
      return response;
    }
  };
}
