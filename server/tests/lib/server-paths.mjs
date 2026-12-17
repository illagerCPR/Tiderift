// server-paths.mjs -- server 测试共用的目录定位（测试位于 server/tests，运行时数据仍在 server/）
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const LIB_DIR = path.dirname(fileURLToPath(import.meta.url));
export const TESTS_DIR = path.resolve(LIB_DIR, '..');
export const SERVER_DIR = path.resolve(TESTS_DIR, '..');
export const WORLD_DIR = path.join(SERVER_DIR, 'world');
export const CONFIG_PATH = path.join(SERVER_DIR, 'config.json');
