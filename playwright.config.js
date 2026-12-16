const { defineConfig, devices } = require('@playwright/test');

// Only Chromium is installed here, so iOS devices are emulated on it (viewport, touch, DPR; not WebKit's engine).
const chromium = (d) => ({ ...d, defaultBrowserType: 'chromium' });
const PORT = 4173;

module.exports = defineConfig({
  testDir: 'tests/e2e',
  timeout: 60_000,
  expect: { timeout: 5_000 },
  fullyParallel: true,
  reporter: 'list',
  use: {
    baseURL: 'http://localhost:' + PORT,
    launchOptions: {
      // `marbolium.test` stands in for production: any host but localhost turns off the game's dev mode
      // (results persist per day). It is mapped to the local server.
      args: [
        '--host-resolver-rules=MAP marbolium.test 127.0.0.1',
      ],
    },
  },
  webServer: { command: 'node tests/server.js', port: PORT, reuseExistingServer: true },
  projects: [
    { name: 'pixel-7', use: devices['Pixel 7'] },
    { name: 'iphone-se', use: chromium(devices['iPhone SE']) },
    { name: 'iphone-14-landscape', use: chromium(devices['iPhone 14 landscape']) },
    { name: 'iphone-se-landscape', use: chromium(devices['iPhone SE landscape']) },
    { name: 'ipad-mini', use: chromium(devices['iPad Mini']) },
    { name: 'desktop', use: { ...devices['Desktop Chrome'], viewport: { width: 1280, height: 800 } } },
  ],
});
