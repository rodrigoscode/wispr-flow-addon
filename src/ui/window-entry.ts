import { createApiClient, httpTransport } from "./api-client.ts";
import { mountApp } from "./app.ts";

const root = document.getElementById("app");
if (root !== null) mountApp(root, createApiClient(httpTransport("")), "window");
