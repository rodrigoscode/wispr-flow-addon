import { homedir } from "node:os";
import { join } from "node:path";

export interface AppDirs {
  readonly config: string;
  readonly state: string;
  readonly data: string;
}

export function appDirs(env: NodeJS.ProcessEnv = process.env, home: string = homedir()): AppDirs {
  const override = env["WISPR_ASSISTANT_HOME"];
  if (override !== undefined && override !== "") {
    return { config: join(override, "config"), state: join(override, "state"), data: join(override, "data") };
  }
  return {
    config: join(env["XDG_CONFIG_HOME"] ?? join(home, ".config"), "wispr-assistant"),
    state: join(env["XDG_STATE_HOME"] ?? join(home, ".local", "state"), "wispr-assistant"),
    data: join(env["XDG_DATA_HOME"] ?? join(home, ".local", "share"), "wispr-assistant"),
  };
}
