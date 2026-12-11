import path from 'path';
import { loadConfig } from './config.js';
import { writeTemplate } from './excel.js';
import { inspect } from './inspect.js';
import { log } from './logger.js';
import { runBatch } from './runner.js';

const [, , command = 'run', ...args] = process.argv;

async function main(): Promise<void> {
  if (command === 'template') {
    const cfg = loadConfig(false);
    const file = await writeTemplate(path.join(cfg.inputDir, 'products-template.xlsx'));
    log(`Template written: ${file}`, 'ok');
  } else if (command === 'inspect') {
    await inspect(Number(args.find((a) => /^\d+$/.test(a)) ?? 10));
  } else if (command === 'run') {
    const file = args.find((a) => !a.startsWith('--'));
    if (!file) throw new Error('Usage: npm start -- <path-to-excel.xlsx> [--dry-run]');
    await runBatch({ file: path.resolve(file), dryRun: args.includes('--dry-run') });
  } else {
    throw new Error(`Unknown command "${command}". Use: run | template | inspect`);
  }
}

main().catch((err) => {
  log(err instanceof Error ? err.message : String(err), 'error');
  process.exit(1);
});
