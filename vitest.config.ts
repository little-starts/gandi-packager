import {defineConfig} from 'vitest/config';

// Source-only rebuild directories under .local are verification artifacts, not suites.
// Native disk flushes and real child processes need bounded resources and a
// separate deadline from an in-memory unit assertion on hosted runners.
export default defineConfig({test:{include:['test/**/*.test.ts'],maxWorkers:process.platform==='win32'?2:4,testTimeout:30000,hookTimeout:15000}});
