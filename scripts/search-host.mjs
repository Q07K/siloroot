#!/usr/bin/env node
import { loadConfig } from '../lib/config.mjs';
import { serveSearch } from '../lib/search-service.mjs';

const cfg = loadConfig(process.argv[2]);
if (!cfg) throw Error('작업 공간을 확인하세요.');
const { server, stop } = serveSearch(cfg);
server.once('listening', () => {
  process.send?.('ready');
  process.disconnect?.();
});
process.once('SIGTERM', stop);
process.once('SIGINT', stop);
