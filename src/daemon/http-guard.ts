export interface GuardDecision {
  readonly allowed: boolean;
  readonly corsOrigin: string | null;
  readonly reason: string | null;
}

export function allowedOrigins(port: number, extensionOrigin: string): ReadonlySet<string> {
  return new Set([`http://127.0.0.1:${port}`, `http://localhost:${port}`, extensionOrigin]);
}

export function guardRequest(headers: { readonly host?: string | undefined; readonly origin?: string | undefined }, port: number, origins: ReadonlySet<string>): GuardDecision {
  const hosts = new Set([`127.0.0.1:${port}`, `localhost:${port}`]);
  if (headers.host === undefined || !hosts.has(headers.host)) return { allowed: false, corsOrigin: null, reason: "host não permitido" };
  if (headers.origin === undefined) return { allowed: true, corsOrigin: null, reason: null };
  if (!origins.has(headers.origin)) return { allowed: false, corsOrigin: null, reason: "origem não permitida" };
  return { allowed: true, corsOrigin: headers.origin, reason: null };
}
