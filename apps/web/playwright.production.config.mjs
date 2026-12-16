import {defineConfig,devices} from '@playwright/test';
const url=process.env.ANIVER_E2E_URL;
if(!url||!['127.0.0.1','localhost'].includes(new URL(url).hostname)||process.env.ANIVER_E2E_DISPOSABLE!=='1')throw new Error('Only explicitly disposable local stack is allowed');
export default defineConfig({testDir:'./e2e/production',timeout:120000,workers:1,retries:0,use:{baseURL:url,trace:'off',...devices['Desktop Chrome']}});
