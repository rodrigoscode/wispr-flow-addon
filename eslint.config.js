import js from "@eslint/js";
import tseslint from "typescript-eslint";
import { builtinModules } from "node:module";

const bareBuiltins = builtinModules.filter((name) => !name.startsWith("_") && !name.includes(":"));

const nodeOnlyImports = {
  group: ["node:*", ...bareBuiltins],
  message: "Esta camada roda sem Node (lógica pura ou navegador). Receba o dado por uma porta em src/core/ports.ts ou pela API HTTP do daemon.",
};

const layer = (name, files, forbidden, ignores = []) => ({
  name: `layer/${name}`,
  files,
  ignores,
  rules: { "no-restricted-imports": ["error", { patterns: forbidden }] },
});

const testsOnly = ["**/*.test.ts"];
const testRunner = { group: ["node:*", "!node:test", "!node:assert", "!node:assert/strict", ...bareBuiltins], message: nodeOnlyImports.message };

const importsOf = (dirs, message) => ({ group: dirs.map((dir) => `**/${dir}/**`), message });

export default tseslint.config(
  { ignores: ["dist/**", "node_modules/**"] },
  js.configs.recommended,
  ...tseslint.configs.strictTypeChecked,
  {
    languageOptions: { parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname } },
    linterOptions: { reportUnusedDisableDirectives: "error" },
    rules: {
      "@typescript-eslint/ban-ts-comment": ["error", { "ts-expect-error": true, "ts-ignore": true, "ts-nocheck": true }],
      "@typescript-eslint/restrict-template-expressions": ["error", { allowNumber: true }],
      "@typescript-eslint/no-confusing-void-expression": ["error", { ignoreArrowShorthand: true }],
      "@typescript-eslint/no-floating-promises": ["error", { allowForKnownSafeCalls: [{ from: "package", package: "node:test", name: ["describe", "it", "test", "suite"] }] }],
      "no-restricted-imports": ["error", { patterns: [{ group: bareBuiltins, message: "Use o prefixo node: (ex.: node:fs) para deixar explícito o que depende de Node." }] }],
      "no-console": "error",
    },
  },
  { files: ["eslint.config.js"], ...tseslint.configs.disableTypeChecked },
  layer("core", ["src/core/**"], [
    nodeOnlyImports,
    importsOf(["adapters", "daemon", "ui", "cli", "integration", "wispr-extension", "shim", "shared"], "src/core é o domínio puro: não pode depender de nenhuma outra camada. Defina uma porta em src/core/ports.ts e implemente em src/adapters."),
  ], testsOnly),
  layer("core-tests", ["src/core/**/*.test.ts"], [
    testRunner,
    importsOf(["adapters", "daemon", "ui", "cli", "integration", "wispr-extension", "shim", "shared"], "Testes do core usam só o core e o node:test."),
  ]),
  layer("shared", ["src/shared/**"], [
    nodeOnlyImports,
    importsOf(["adapters", "daemon", "ui", "cli", "integration", "wispr-extension", "shim"], "src/shared é o contrato entre daemon, UI e extensão (tipos e código sem Node); ele pode usar src/core e nada mais."),
  ], testsOnly),
  layer("shared-tests", ["src/shared/**/*.test.ts"], [testRunner]),
  layer("adapters", ["src/adapters/**"], [
    importsOf(["daemon", "ui", "cli", "integration", "wispr-extension", "shim"], "Adapters implementam portas do core; quem os conecta é src/daemon ou src/cli."),
  ]),
  layer("daemon", ["src/daemon/**"], [
    importsOf(["ui", "cli", "integration", "wispr-extension", "shim"], "O daemon serve a UI já compilada (dist/web) e não importa superfícies nem o instalador."),
  ]),
  layer("ui", ["src/ui/**"], [
    nodeOnlyImports,
    importsOf(["adapters", "daemon", "cli", "integration", "wispr-extension", "shim"], "A UI roda no navegador e na aba do Wispr: fale com o daemon só via src/ui/api-client.ts (contrato em src/shared/api.ts)."),
  ], testsOnly),
  layer("ui-tests", ["src/ui/**/*.test.ts"], [testRunner]),
  layer("wispr-extension", ["src/wispr-extension/**"], [
    importsOf(["adapters", "daemon", "cli", "integration", "shim", "core"], "A extensão roda dentro do Wispr e deve ser fina: só repassa eventos ao daemon (src/shared/api.ts) e monta a UI de src/ui. Lógica nova vai para src/core."),
  ]),
  layer("shim", ["src/shim/**"], [
    { group: ["../*"], message: "O shim é injetado no processo principal do Wispr e precisa ser autocontido: só arquivos de src/shim, módulos node:* e electron." },
  ]),
  layer("integration", ["src/integration/**"], [
    importsOf(["daemon", "ui", "cli", "wispr-extension", "core"], "O instalador mexe só no Wispr (asar, AppImage, desktop entries); não depende do assistente em si."),
  ]),
  {
    name: "ui-renders-in-hidden-windows",
    files: ["src/ui/**"],
    rules: {
      "no-restricted-globals": ["error",
        { name: "requestAnimationFrame", message: "A aba roda dentro do Wispr, cuja janela fica escondida (Chromium pausa rAF): a UI nunca redesenharia. Agende com window.setTimeout." },
      ],
      "no-restricted-properties": ["error",
        { object: "window", property: "requestAnimationFrame", message: "A aba roda dentro do Wispr, cuja janela fica escondida (Chromium pausa rAF): a UI nunca redesenharia. Agende com window.setTimeout." },
      ],
    },
  },
  {
    name: "no-console-outside-entrypoints",
    files: ["src/cli/**", "scripts/**"],
    rules: { "no-console": "off" },
  },
);
