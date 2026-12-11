import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { readProducts, writeTemplate } from '../src/excel.js';

test('template can be read back and sample rows are skipped (Run=N)', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'epos-'));
  const file = await writeTemplate(path.join(dir, 't.xlsx'));
  const { rows, issues } = await readProducts(file);
  assert.equal(issues.length, 0);
  assert.ok(rows.length > 0);
  assert.ok(rows.every((r) => r.run === false));
});
