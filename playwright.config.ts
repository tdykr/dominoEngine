import { existsSync } from "node:fs";
import { join } from "node:path";
import { chromium, defineConfig } from "@playwright/test";

const chrome = process.env.PROGRAMFILES && join(process.env.PROGRAMFILES, "Google", "Chrome", "Application", "chrome.exe");
const localExecutable = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE ?? (!existsSync(chromium.executablePath()) && chrome && existsSync(chrome) ? chrome : undefined);
const url = "http://127.0.0.1:5174";

export default defineConfig({
  testDir: "./tests/e2e",
  timeout: 240000,
  expect: { timeout: 12000 },
  workers: 1,
  use: {
    baseURL: url,
    viewport: { width: 1440, height: 900 },
    launchOptions: {
      executablePath: localExecutable,
      args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--disable-dev-shm-usage"],
    },
    trace: "retain-on-failure",
  },
  webServer: {
    command: "npm run dev",
    url: url + "/api/health",
    env: { DOMINO_PORT: "5174" },
    reuseExistingServer: false,
    timeout: 60000,
  },
});
