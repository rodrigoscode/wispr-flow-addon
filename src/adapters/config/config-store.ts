import { join } from "node:path";
import { parseConfig, type AssistantConfig } from "../../core/config.ts";
import { readJsonFile, writeJsonFileAtomic } from "./json-file.ts";

export class ConfigStore {
  readonly path: string;
  #current: AssistantConfig;
  #warnings: readonly string[] = [];

  private constructor(path: string, config: AssistantConfig, warnings: readonly string[]) {
    this.path = path;
    this.#current = config;
    this.#warnings = warnings;
  }

  static async open(configDir: string): Promise<ConfigStore> {
    const path = join(configDir, "config.json");
    const parsed = parseConfig(await readJsonFile(path));
    return new ConfigStore(path, parsed.config, parsed.warnings);
  }

  get current(): AssistantConfig {
    return this.#current;
  }

  get warnings(): readonly string[] {
    return this.#warnings;
  }

  async replace(input: unknown): Promise<{ readonly config: AssistantConfig; readonly warnings: readonly string[] }> {
    const parsed = parseConfig(input);
    await writeJsonFileAtomic(this.path, parsed.config);
    this.#current = parsed.config;
    this.#warnings = parsed.warnings;
    return parsed;
  }
}
