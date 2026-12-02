import {defineConfig} from '@playwright/test';

export default defineConfig({
  testDir:'./tests',testMatch:'experience.spec.mjs',workers:1,retries:0,timeout:45000,
  outputDir:'../.work/editor-experience/results',
  reporter:[['list'],['json',{outputFile:'../.work/editor-experience/playwright.json'}]],
  globalSetup:'./tests/experience-inputs.mjs',
  use:{browserName:'chromium',baseURL:'http://127.0.0.1:4192',viewport:{width:1440,height:1000},screenshot:'on',trace:'retain-on-failure'},
  webServer:{command:'P3_TEST_PORT=4192 node tests/server.mjs',url:'http://127.0.0.1:4192/health',reuseExistingServer:false}
});
