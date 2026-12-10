import { defineConfig } from '@playwright/test';

const apiUrl = 'http://127.0.0.1:4310';
const webUrl = 'http://127.0.0.1:4178';
const chromiumExecutable = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE;

export default defineConfig({
  testDir: './e2e',
  workers: 1,
  forbidOnly: Boolean(process.env.CI),
  reporter: 'list',
  use: {
    baseURL: webUrl,
    browserName: 'chromium',
    launchOptions: { executablePath: chromiumExecutable },
    trace: 'retain-on-failure',
  },
  webServer: [
    {
      command: 'node e2e/start-api.mjs',
      url: `${apiUrl}/api/health`,
      reuseExistingServer: false,
      gracefulShutdown: { signal: 'SIGTERM', timeout: 5000 },
    },
    {
      command: 'npm --prefix web run dev -- --port 4178 --strictPort',
      url: webUrl,
      env: { API_PROXY_TARGET: apiUrl },
      reuseExistingServer: false,
      gracefulShutdown: { signal: 'SIGTERM', timeout: 5000 },
    },
  ],
});
