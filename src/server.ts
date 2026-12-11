import fs from 'fs';
import http from 'http';
import path from 'path';
import { exec } from 'child_process';
import { ROOT, loadConfig } from './config.js';
import { writeTemplate } from './excel.js';
import { inspect } from './inspect.js';
import { MfaChannel, log, logBus } from './logger.js';
import { runBatch } from './runner.js';

const PORT = Number(process.env.UI_PORT ?? 4173);
const cfg = loadConfig(false);
const mfa = new MfaChannel();
const clients = new Set<http.ServerResponse>();
const state = { running: false, lastResults: '' };

logBus.on('line', (e: { level: string; line: string }) => {
  for (const c of clients) c.write(`data: ${JSON.stringify(e)}\n\n`);
});

const json = (res: http.ServerResponse, code: number, body: unknown) => {
  res.writeHead(code, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(body));
};

const readBody = (req: http.IncomingMessage, limit = 20 * 1024 * 1024) =>
  new Promise<Buffer>((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on('data', (c: Buffer) => {
      size += c.length;
      if (size > limit) {
        reject(new Error('File too large'));
        req.destroy();
      } else chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });

async function background(task: () => Promise<void>): Promise<void> {
  state.running = true;
  try {
    await task();
  } catch (err) {
    log(err instanceof Error ? err.message : String(err), 'error');
  } finally {
    state.running = false;
    logBus.emit('line', { level: 'done', line: '__done__' });
  }
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url ?? '/', `http://localhost:${PORT}`);
  try {
    if (req.method === 'GET' && url.pathname === '/') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      return void res.end(fs.readFileSync(path.join(ROOT, 'ui', 'index.html')));
    }

    if (req.method === 'GET' && url.pathname === '/api/events') {
      res.writeHead(200, {
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-cache',
        Connection: 'keep-alive',
      });
      res.write('\n');
      clients.add(res);
      return void req.on('close', () => clients.delete(res));
    }

    if (req.method === 'GET' && url.pathname === '/api/status') {
      return json(res, 200, state);
    }

    if (req.method === 'GET' && url.pathname === '/api/template') {
      const file = await writeTemplate(path.join(cfg.inputDir, 'products-template.xlsx'));
      res.writeHead(200, {
        'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'Content-Disposition': 'attachment; filename="products-template.xlsx"',
      });
      return void res.end(fs.readFileSync(file));
    }

    if ((req.method === 'GET' || req.method === 'HEAD') && url.pathname === '/api/results') {
      if (!state.lastResults || !fs.existsSync(state.lastResults)) return json(res, 404, { error: 'No results yet' });
      res.writeHead(200, {
        'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'Content-Disposition': `attachment; filename="${path.basename(state.lastResults)}"`,
      });
      return void res.end(fs.readFileSync(state.lastResults));
    }

    if (req.method === 'POST' && url.pathname === '/api/mfa') {
      const { code } = JSON.parse((await readBody(req, 4096)).toString() || '{}');
      if (!/^\d{4,8}$/.test(String(code ?? ''))) return json(res, 400, { error: 'Enter the numeric SMS code' });
      mfa.submit(String(code));
      return json(res, 200, { ok: true });
    }

    if (req.method === 'POST' && (url.pathname === '/api/run' || url.pathname === '/api/inspect')) {
      if (state.running) return json(res, 409, { error: 'A run is already in progress' });

      if (url.pathname === '/api/inspect') {
        void background(() => inspect(10, mfa));
        return json(res, 202, { ok: true });
      }

      const name = path.basename(url.searchParams.get('name') ?? 'products.xlsx');
      if (!/\.xlsx$/i.test(name)) return json(res, 400, { error: 'Please choose an .xlsx file' });
      const body = await readBody(req);
      if (body.length === 0) return json(res, 400, { error: 'The file is empty' });
      fs.mkdirSync(cfg.inputDir, { recursive: true });
      const file = path.join(cfg.inputDir, name);
      fs.writeFileSync(file, body);

      void background(async () => {
        const summary = await runBatch({ file, dryRun: url.searchParams.get('dryRun') === '1', mfa });
        state.lastResults = summary.resultsFile;
      });
      return json(res, 202, { ok: true });
    }

    json(res, 404, { error: 'Not found' });
  } catch (err) {
    json(res, 500, { error: err instanceof Error ? err.message : String(err) });
  }
});

server.listen(PORT, '127.0.0.1', () => {
  const addr = `http://localhost:${PORT}`;
  log(`EPOS Now Product Manager is running at ${addr} (press Ctrl+C to stop)`, 'ok');
  if (process.env.NO_BROWSER !== '1') exec(`start "" "${addr}"`);
});

