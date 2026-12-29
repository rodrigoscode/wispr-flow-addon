import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { showExtensionTabWhileRecording } from "./renderer-patches.ts";

describe("aba da extensão durante a gravação", () => {
  it("tira a exigência de reunião encerrada na janela de reunião (Wispr 1.6)", () => {
    const source = "a,Wn=(0,ke.CU)(e=>e.extensionNotepadTab??null),Hn=Mn&&Bn?Wn:null,[qn,Un]=x";
    assert.equal(showExtensionTabWhileRecording(source), "a,Wn=(0,ke.CU)(e=>e.extensionNotepadTab??null),Hn=Bn?Wn:null,[qn,Un]=x");
  });

  it("tira a mesma exigência no notetaker embutido no hub", () => {
    const source = "Dn=!(0,Hse.on)(te),zn=(0,Pt.CU)(e=>e.extensionNotepadTab??null),Ln=Tn&&Dn?zn:null,";
    assert.equal(showExtensionTabWhileRecording(source), "Dn=!(0,Hse.on)(te),zn=(0,Pt.CU)(e=>e.extensionNotepadTab??null),Ln=Dn?zn:null,");
  });

  it("não mexe quando o trecho mudou ou aparece mais de uma vez", () => {
    assert.equal(showExtensionTabWhileRecording("zn=(0,Pt.CU)(e=>e.extensionNotepadTab),Ln=zn"), null);
    const twice = "W=(0,k.CU)(e=>e.extensionNotepadTab??null),H=M&&B?W:null;";
    assert.equal(showExtensionTabWhileRecording(twice + twice), null);
  });
});
