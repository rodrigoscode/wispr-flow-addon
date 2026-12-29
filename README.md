# wispr-flow-addon

Assistente de reunião ao vivo para o notetaker do [Wispr Flow](https://wisprflow.ai). Ele detecta perguntas na transcrição e responde usando Claude, Codex, Gemini ou qualquer provedor com API.

Depois de instalado, o Wispr Flow ganha uma aba **Assistente** no notetaker e uma página **Assistente IA** no menu lateral. Um daemon local (systemd) atende as duas.

## Requisitos

- Linux com o Wispr Flow instalado (AppImage)
- Node.js 24 (`mise install`)

## Uso

```bash
npm install
npm run build
node src/cli/main.ts install     # integra ao Wispr Flow e instala o daemon
node src/cli/main.ts doctor      # verifica a instalação
node src/cli/main.ts uninstall   # desfaz a integração
```

Para ver todos os comandos (`providers`, `login`, `ask`, `window`...), rode `node src/cli/main.ts` sem argumentos.

## Desenvolvimento

```bash
npm run check   # tipos, lint, testes e política de comentários
```
