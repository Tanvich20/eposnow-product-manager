import 'dotenv/config';
import path from 'path';
import { fileURLToPath } from 'url';

const here = path.dirname(fileURLToPath(import.meta.url));
export const ROOT = path.resolve(here, '..');

export const URLS = {
  login: 'https://www.eposnow.com/au/login/',
  backOfficeHome: 'https://www.eposnowhq.com/hq/reports/home',
};

export interface Config {
  email: string;
  password: string;
  mfaWaitMs: number;
  headless: boolean;
  slowMo: number;
  timeout: number;
  reuseSession: boolean;
  cloudSync: boolean;
  workers: number;
  authFile: string;
  inputDir: string;
  outputDir: string;
  snapshotDir: string;
}

const bool = (v: string | undefined, d: boolean) =>
  v === undefined || v === '' ? d : /^(1|true|yes|y)$/i.test(v);
const num = (v: string | undefined, d: number) => {
  const n = Number(v);
  return v && Number.isFinite(n) && n >= 0 ? n : d;
};

export function loadConfig(requireCredentials = true): Config {
  const email = process.env.EPOS_EMAIL ?? '';
  const password = process.env.EPOS_PASSWORD ?? '';
  if (requireCredentials && (!email || !password)) {
    throw new Error(
      'EPOS_EMAIL and EPOS_PASSWORD must be set in the .env file (copy .env.example to .env).',
    );
  }
  return {
    email,
    password,
    mfaWaitMs: num(process.env.MFA_WAIT_MINUTES, 3) * 60_000,
    headless: bool(process.env.HEADLESS, false),
    slowMo: num(process.env.SLOW_MO, 150),
    timeout: num(process.env.ACTION_TIMEOUT_MS, 20_000),
    reuseSession: bool(process.env.REUSE_SESSION, true),
    cloudSync: bool(process.env.CLOUD_SYNC, true),
    workers: Math.min(3, Math.max(1, Math.floor(num(process.env.WORKERS, 1)))),
    authFile: path.join(ROOT, '.auth', 'state.json'),
    inputDir: path.join(ROOT, 'input'),
    outputDir: path.join(ROOT, 'output'),
    snapshotDir: path.join(ROOT, 'snapshots'),
  };
}
