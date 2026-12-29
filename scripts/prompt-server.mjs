#!/usr/bin/env node
import { servePrompt } from '../lib/prompt-stdio.mjs';

const backup = process.argv[2] === '--recover';
if (!backup && process.argv[2] !== '--reset') process.exit(1);
await servePrompt(backup ? 'siloroot_recovery' : 'siloroot_prompt', backup);
