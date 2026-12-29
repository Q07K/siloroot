#!/usr/bin/env node
// 기본·예비 서버의 실행 파일과 프로세스에 의존하지 않는 별도 stdio 연결.
import { servePrompt } from '../lib/prompt-stdio.mjs';

await servePrompt('siloroot_standby', true);
