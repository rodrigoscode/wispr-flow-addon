export interface ContractAnchor {
  readonly file: "main" | "bootstrap" | "hub";
  readonly needle: string;
  readonly why: string;
}

export const wisprContract: readonly ContractAnchor[] = [
  { file: "main", needle: '"extension-system"', why: "nome da feature flag que o shim liga" },
  { file: "main", needle: "custom-paths.json", why: "arquivo onde o shim registra a pasta da extensão" },
  { file: "main", needle: "extensions-state.json", why: "arquivo onde a extensão fica habilitada" },
  { file: "main", needle: "registerNotepadTab", why: "API que cria a aba ao lado de Transcript" },
  { file: "main", needle: "wispr-extension", why: "protocolo que serve a UI da extensão" },
  { file: "main", needle: "posthog.com", why: "origem das feature flags interceptadas pelo shim" },
  { file: "main", needle: "live.ndjson", why: "arquivo da transcrição ao vivo lido pelo daemon" },
  { file: "bootstrap", needle: "must use a default export", why: "formato do index.js da extensão (export default)" },
  { file: "bootstrap", needle: "registerNotepadTab", why: "método do host usado pela extensão" },
  { file: "bootstrap", needle: "onNotetakerStateChange", why: "evento de reunião repassado ao daemon" },
  { file: "hub", needle: "extensionNotepadTab", why: "o hub renderiza a aba da extensão" },
];

export interface ContractReport {
  readonly compatible: boolean;
  readonly missing: readonly ContractAnchor[];
}

export function checkWisprContract(sources: Readonly<Record<ContractAnchor["file"], string>>, contract: readonly ContractAnchor[] = wisprContract): ContractReport {
  const missing = contract.filter((anchor) => !sources[anchor.file].includes(anchor.needle));
  return { compatible: missing.length === 0, missing };
}

export const contractFiles: Readonly<Record<ContractAnchor["file"], string>> = {
  main: ".webpack/main/index.js",
  bootstrap: ".webpack/main/extensionBootstrap.js",
  hub: ".webpack/renderer/hub/index.js",
};
