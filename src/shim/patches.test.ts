import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { enableFlagInDiskCache, enableFlagInPosthogResponse, isPosthogFlagsUrl, withCustomPath, withExtensionEnabledByDefault, wrapFetchForFlags } from "./patches.ts";

describe("shim: liga a flag extension-system", () => {
  it("na resposta /flags v2 do PostHog", () => {
    const payload = { flags: { "extension-system": { key: "extension-system", enabled: false }, other: { enabled: true } } };
    assert.equal(enableFlagInPosthogResponse(payload), true);
    assert.equal((payload.flags["extension-system"] as { enabled: boolean }).enabled, true);
    assert.equal(enableFlagInPosthogResponse(payload), false);
  });

  it("na resposta /decide v4 do PostHog", () => {
    const payload = { featureFlags: { "extension-system": false } };
    assert.equal(enableFlagInPosthogResponse(payload), true);
    assert.equal(payload.featureFlags["extension-system"], true);
  });

  it("no cache em disco feature-flags-cache.json", () => {
    const cache = { anonymous: { schemaVersion: 1, flags: { "extension-system": { enabled: false } } }, identified: { flags: {} } };
    assert.equal(enableFlagInDiskCache(cache), true);
    assert.deepEqual(cache.identified.flags, { "extension-system": { enabled: true } });
    assert.equal(enableFlagInDiskCache(cache), false);
  });

  it("só intercepta URLs de flags do PostHog", () => {
    assert.equal(isPosthogFlagsUrl("https://us.i.posthog.com/flags/?v=2"), true);
    assert.equal(isPosthogFlagsUrl(new URL("https://eu.i.posthog.com/decide/?v=4")), true);
    assert.equal(isPosthogFlagsUrl({ url: "https://us.i.posthog.com/flags/" }), true);
    assert.equal(isPosthogFlagsUrl("https://us.i.posthog.com/batch/"), false);
    assert.equal(isPosthogFlagsUrl("https://evil.com/flags/?posthog.com"), false);
  });

  it("reescreve a resposta mantendo status e sem content-length antigo", async () => {
    const original: typeof fetch = () => Promise.resolve(new Response('{"flags":{}}', { status: 200, headers: { "content-length": "12", "x-a": "1" } }));
    let patched = 0;
    const response = await wrapFetchForFlags(original, () => patched++)("https://us.i.posthog.com/flags/?v=2");
    assert.equal(response.headers.get("x-a"), "1");
    assert.equal(((await response.json()) as { flags: Record<string, { enabled: boolean }> }).flags["extension-system"]?.enabled, true);
    assert.equal(patched, 1);
  });

  it("devolve a resposta original se não for JSON", async () => {
    const original: typeof fetch = () => Promise.resolve(new Response("oops", { status: 200 }));
    const response = await wrapFetchForFlags(original, () => undefined)("https://us.i.posthog.com/flags/");
    assert.equal(await response.text(), "oops");
  });
});

describe("shim: registra a extensão", () => {
  it("adiciona o caminho uma vez e preserva os do usuário", () => {
    assert.deepEqual(withCustomPath(undefined, "/x").value, ["/x"]);
    assert.deepEqual(withCustomPath(["/a", { path: "/x", disabled: true }], "/x"), { value: ["/a", { path: "/x", disabled: true }], changed: false });
  });

  it("habilita por padrão sem sobrescrever a escolha do usuário", () => {
    assert.deepEqual(withExtensionEnabledByDefault({}, "wa").value, { wa: true });
    assert.deepEqual(withExtensionEnabledByDefault({ wa: false }, "wa"), { value: { wa: false }, changed: false });
  });
});
