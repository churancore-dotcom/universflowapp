export interface CrashReport {
  id: string;
  timestamp: number;
  name: string;
  stack: string;
  version: string;
  thread: string;
}

// Stack frames only: error messages can contain email addresses, entered
// searches, API payloads and signed URLs. Never retain those in crash reports.
export function safeCrashStack(stack: string): string {
  return stack.split('\n').filter(line => /^\s*at\s/.test(line) || /^[\w.$]+\([\w.]+:\d+\)$/.test(line))
    .slice(0, 40).map(line => line
      .replace(/https?:\/\/[^\s)]+/g, url => {
        try { const u = new URL(url); return `${u.origin}${u.pathname}`; } catch { return '[url]'; }
      })
      .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, '[email]'))
    .join('\n').slice(0, 6000);
}

export function parseCrashReports(value: unknown): CrashReport[] {
  if (!Array.isArray(value)) return [];
  return value.filter((v): v is CrashReport => {
    if (!v || typeof v !== 'object') return false;
    return typeof v.id === 'string' && v.id.length <= 100 &&
      typeof v.timestamp === 'number' && Number.isFinite(v.timestamp) &&
      typeof v.name === 'string' && typeof v.stack === 'string' &&
      typeof v.version === 'string' && typeof v.thread === 'string';
  }).slice(-20);
}
/**
 * Report name without the message (messages can hold private text). React's
 * production errors are only a public code number, so that number is kept:
 * without it every React failure arrived as a bare "Error" nobody could act on.
 */
export function crashName(error: unknown): string {
  if (!(error instanceof Error)) return 'UnhandledRejection';
  const name = error.name.replace(/[^\w.$]/g, '').slice(0, 100) || 'Error';
  const react = /^Minified React error #(\d{1,4})\b/.exec(error.message ?? '');
  return react ? `${name}.React${react[1]}` : name;
}
