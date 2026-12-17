import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { safeCrashStack, parseCrashReports } from './crashPayload';

const mocks = vi.hoisted(() => ({ insert: vi.fn(), pending: vi.fn(), acknowledge: vi.fn(), native: vi.fn(() => true) }));
vi.mock('@capacitor/core', () => ({ Capacitor: { isNativePlatform: mocks.native }, registerPlugin: () => ({ pending: mocks.pending, acknowledge: mocks.acknowledge }) }));
vi.mock('@/integrations/supabase/client', () => ({ supabase: { from: () => ({ insert: mocks.insert }) } }));

const report = { id: '67c1275b-5c3d-439a-819e-9c96493d7f41', timestamp: 1796380000000, name: 'java.lang.IllegalStateException', stack: 'com.universeflow.app.Player.play(Player.kt:42)', version: '1.2.3', thread: 'background' };
const store = new Map<string, string>();

describe('APK crash reports', () => {
  beforeEach(() => {
    vi.resetModules(); vi.clearAllMocks(); store.clear();
    mocks.pending.mockResolvedValue({ reports: [report] });
    mocks.acknowledge.mockResolvedValue(undefined);
    mocks.insert.mockResolvedValue({ error: null });
    mocks.native.mockReturnValue(true);
    vi.stubGlobal('localStorage', { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => store.set(k, v) });
  });
  afterEach(() => vi.unstubAllGlobals());

  it('keeps frames but removes messages, signed URL queries and emails', () => {
    const stack = safeCrashStack('Error: user@example.com token=secret\n at play (https://universflow.in/player.js?token=secret:5:2)\n at user@example.com');
    expect(stack).toContain('https://universflow.in/player.js');
    expect(stack).not.toContain('secret');
    expect(stack).not.toContain('user@example.com');
    expect(safeCrashStack(report.stack)).toBe(report.stack);
  });
  it('rejects malformed saved reports and caps the queue at 20', () => {
    expect(parseCrashReports([null, { id: 'bad' }])).toEqual([]);
    expect(parseCrashReports(Array.from({ length: 30 }, () => report))).toHaveLength(20);
  });
  it('delivers native reports with version and stack then acknowledges exactly that ID', async () => {
    const { flushApkCrashes } = await import('./crashReporting');
    await flushApkCrashes();
    expect(mocks.insert).toHaveBeenCalledWith(expect.objectContaining({ id: report.id, event_type: 'apk_native_crash', severity: 'error', details: expect.objectContaining({ version: '1.2.3', stack: report.stack }) }));
    expect(mocks.acknowledge).toHaveBeenCalledWith({ ids: [report.id] });
  });
  it('retains failed uploads for the next retry instead of acknowledging', async () => {
    mocks.insert.mockResolvedValueOnce({ error: { code: 'NETWORK' } });
    const { flushApkCrashes } = await import('./crashReporting');
    await flushApkCrashes();
    expect(mocks.acknowledge).not.toHaveBeenCalled();
    await flushApkCrashes();
    expect(mocks.acknowledge).toHaveBeenCalledWith({ ids: [report.id] });
  });
  it('acknowledges an already delivered UUID after restart without inserting duplicates', async () => {
    mocks.insert.mockResolvedValue({ error: { code: '23505' } });
    const { flushApkCrashes } = await import('./crashReporting');
    await flushApkCrashes();
    expect(mocks.acknowledge).toHaveBeenCalledWith({ ids: [report.id] });
  });
  it('does not report browser visits as APK crashes', async () => {
    mocks.native.mockReturnValue(false);
    const { flushApkCrashes } = await import('./crashReporting');
    await flushApkCrashes();
    expect(mocks.pending).not.toHaveBeenCalled();
    expect(mocks.insert).not.toHaveBeenCalled();
  });
});
describe('crashName', () => {
  it('keeps the public React error number', async () => {
    const { crashName } = await import('@/lib/crashPayload');
    expect(crashName(new Error('Minified React error #418; visit https://react.dev/errors/418 for the full message'))).toBe('Error.React418');
  });
  it('never keeps a private message', async () => {
    const { crashName } = await import('@/lib/crashPayload');
    expect(crashName(new TypeError('user a@b.com searched "secret"'))).toBe('TypeError');
    expect(crashName('boom')).toBe('UnhandledRejection');
  });
});
