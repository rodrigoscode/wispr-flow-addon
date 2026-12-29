import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { defaultConfig, parseConfig } from "./config.ts";

describe("parseConfig", () => {
  it("arquivo vazio vira a configuração padrão", () => {
    assert.deepEqual(parseConfig(undefined), { config: defaultConfig, warnings: [] });
  });

  it("aplica valores parciais e mantém o resto", () => {
    const { config, warnings } = parseConfig({ provider: "codex-cli", providers: { "openai-api": { model: "gpt-x", baseUrl: "https://openrouter.ai/api/v1/" } }, detection: { mode: "manual" } });
    assert.deepEqual(warnings, []);
    assert.equal(config.provider, "codex-cli");
    assert.equal(config.providers["openai-api"].model, "gpt-x");
    assert.equal(config.providers["openai-api"].baseUrl, "https://openrouter.ai/api/v1");
    assert.equal(config.providers["claude-cli"].command, "claude");
    assert.equal(config.detection.mode, "manual");
    assert.equal(config.detection.cooldownMs, defaultConfig.detection.cooldownMs);
  });

  it("campos inválidos caem no padrão com aviso, em vez de derrubar o daemon", () => {
    const { config, warnings } = parseConfig({ provider: "skynet", port: 80, attachments: "docs", detection: { mode: "sempre", sources: ["system", "tv"] } });
    assert.equal(config.provider, "claude-cli");
    assert.equal(config.port, defaultConfig.port);
    assert.deepEqual(config.attachments, []);
    assert.deepEqual(config.detection.sources, ["system"]);
    assert.equal(warnings.length, 4);
  });
});
