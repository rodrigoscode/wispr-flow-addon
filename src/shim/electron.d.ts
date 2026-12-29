declare module "electron" {
  export const app: { getPath(name: "userData"): string };
  export const net: { fetch?: typeof fetch } | undefined;
}
