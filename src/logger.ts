import { EventEmitter } from 'events';

export const logBus = new EventEmitter();

export type LogLevel = 'info' | 'warn' | 'error' | 'ok';

export function log(message: string, level: LogLevel = 'info'): void {
  const line = `[${new Date().toLocaleTimeString()}] ${message}`;
  const out = level === 'error' ? console.error : console.log;
  out(line);
  logBus.emit('line', { level, line });
}

/** Lets the UI (or anything else) hand an SMS code to the running login. */
export class MfaChannel {
  private pending: string | null = null;
  submit(code: string): void {
    this.pending = code.trim();
  }
  take(): string | null {
    const c = this.pending;
    this.pending = null;
    return c;
  }
}
