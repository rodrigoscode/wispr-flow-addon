import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { integrationMarker, restoreDesktopEntry, rewriteDesktopEntry, systemdUnits } from "./desktop.ts";

const appImage = "/home/u/.local/share/wispr-flow/WisprFlow.AppImage";
const launcher = "/home/u/.local/bin/wispr-assistant";
const original = [
  "[Desktop Entry]",
  "Type=Application",
  "Name=Wispr Flow",
  `Exec=${appImage} %u`,
  `TryExec=${appImage}`,
  "Actions=quit;",
  "",
  "[Desktop Action quit]",
  "Name=Quit Wispr Flow",
  `Exec=${appImage} --quit-app`,
].join("\n");

describe("desktop entries", () => {
  it("passa a abrir o Wispr pelo lançador, preservando argumentos", () => {
    const { content, changed } = rewriteDesktopEntry(original, appImage, launcher);
    assert.equal(changed, true);
    assert.ok(content.includes(`Exec=${launcher} launch %u`));
    assert.ok(content.includes(`Exec=${launcher} launch --quit-app`));
    assert.ok(content.includes(`TryExec=${launcher}`));
    assert.equal(content.split("\n")[1], integrationMarker);
  });

  it("é idempotente e reversível", () => {
    const once = rewriteDesktopEntry(original, appImage, launcher).content;
    assert.equal(rewriteDesktopEntry(once, appImage, launcher).changed, false);
    assert.equal(restoreDesktopEntry(once, appImage, launcher), original);
  });

  it("não mexe em entradas de outros programas", () => {
    assert.equal(rewriteDesktopEntry("[Desktop Entry]\nExec=/bin/true", appImage, launcher).changed, false);
  });

  it("observa o AppImage para reaplicar após atualizações", () => {
    const units = systemdUnits(launcher, [appImage]);
    assert.match(units["wispr-assistant-integrate.path"] ?? "", new RegExp(`PathChanged=${appImage}`));
    assert.match(units["wispr-assistant.service"] ?? "", /ExecStart=.* daemon/);
  });
});
