import { homedir } from "node:os";
import { join } from "node:path";

export interface WisprPaths {
  readonly userData: string;
  readonly meetingsDir: string;
  readonly extensionsDir: string;
  readonly appImage: string;
}

export function wisprPaths(env: NodeJS.ProcessEnv = process.env, home: string = homedir()): WisprPaths {
  const configHome = env["XDG_CONFIG_HOME"] ?? join(home, ".config");
  const dataHome = env["XDG_DATA_HOME"] ?? join(home, ".local", "share");
  const userData = env["WISPR_ASSISTANT_WISPR_USER_DATA"] ?? join(configHome, "Wispr Flow");
  return {
    userData,
    meetingsDir: join(userData, "meetings"),
    extensionsDir: join(userData, "extensions"),
    appImage: env["WISPR_ASSISTANT_APPIMAGE"] ?? join(dataHome, "wispr-flow", "WisprFlow.AppImage"),
  };
}

export const liveTranscriptFileName = "live.ndjson";
