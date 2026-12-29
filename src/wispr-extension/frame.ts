import type { WisprSurface } from "../shared/api.ts";
import { createApiClient } from "../ui/api-client.ts";
import { mountApp } from "../ui/app.ts";
import { wisprBridgeTransport } from "../ui/wispr-bridge-transport.ts";

export function mountWisprFrame(surface: WisprSurface): void {
  const root = document.getElementById("root") ?? document.body.appendChild(document.createElement("div"));
  document.body.style.margin = "0";
  mountApp(root, createApiClient(wisprBridgeTransport()), surface);
}
