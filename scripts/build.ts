import { build } from "esbuild";
import { copyFile, mkdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { defaultPort } from "../src/core/config.ts";
import { extensionName, wisprRenderFiles } from "../src/shared/api.ts";

const root = new URL("..", import.meta.url).pathname;
const dist = join(root, "dist");
const port = Number(process.env["WISPR_ASSISTANT_PORT"] ?? defaultPort);
const daemonUrl = JSON.stringify(`http://127.0.0.1:${port}`);
const version = (await import("../package.json", { with: { type: "json" } })).default.version;
const extensionDist = join(dist, "wispr-extension", extensionName, "dist");

await rm(dist, { recursive: true, force: true });
await mkdir(join(dist, "web"), { recursive: true });
await mkdir(extensionDist, { recursive: true });

const shared = { bundle: true, minify: false, sourcemap: false, logLevel: "warning" } as const;
await Promise.all([
  build({ ...shared, entryPoints: [join(root, "src/ui/window-entry.ts")], outfile: join(dist, "web/app.js"), format: "iife", platform: "browser", target: "chrome120" }),
  ...Object.values(wisprRenderFiles).map((name) => build({ ...shared, entryPoints: [join(root, `src/wispr-extension/${name}.ts`)], outfile: join(extensionDist, `${name}.js`), format: "iife", platform: "browser", target: "chrome120" })),
  build({ ...shared, entryPoints: [join(root, "src/wispr-extension/main.ts")], outfile: join(extensionDist, "index.js"), format: "cjs", platform: "node", target: "node20", define: { __DAEMON_URL__: daemonUrl, __EXTENSION_VERSION__: JSON.stringify(version) } }),
  build({ ...shared, entryPoints: [join(root, "src/shim/entry.ts")], outfile: join(dist, "shim/wispr-assistant-shim.js"), format: "cjs", platform: "node", target: "node20", external: ["electron"] }),
]);
await copyFile(join(root, "src/ui/index.html"), join(dist, "web/index.html"));
await copyFile(join(root, "src/ui/styles.css"), join(dist, "web/app.css"));
await Promise.all(Object.values(wisprRenderFiles).map((name) => copyFile(join(root, "src/ui/styles.css"), join(extensionDist, `${name}.css`))));
await writeFile(join(dist, "wispr-extension", extensionName, "package.json"), JSON.stringify({
  name: extensionName,
  displayName: "Assistente de reunião",
  subtitle: "Responde em tempo real as perguntas da reunião com Claude, Codex, Gemini ou uma API",
  version,
}, null, 2) + "\n");
console.log(`build ok → ${dist} (daemon ${daemonUrl})`);
