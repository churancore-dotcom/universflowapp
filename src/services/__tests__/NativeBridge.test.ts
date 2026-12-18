import { beforeEach, expect, it, vi } from 'vitest';
const { addListener, keepAlive } = vi.hoisted(() => ({ addListener: vi.fn(), keepAlive: vi.fn() }));
vi.mock('@capacitor/core', () => ({
  Capacitor: { isNativePlatform: () => true },
  registerPlugin: () => ({ addListener, keepAlive }),
}));
beforeEach(() => { vi.resetModules(); vi.resetAllMocks(); vi.stubGlobal('window', {}); });
it('handles a missing plugin and permits attaching again after failure', async () => {
  addListener.mockRejectedValueOnce(new Error('Not implemented')).mockResolvedValue({ remove: vi.fn() });
  keepAlive.mockRejectedValue(new Error('Not implemented'));
  const { initNativeBridge } = await import('../NativeBridge');
  initNativeBridge(vi.fn(), vi.fn());
  await Promise.resolve();
  await Promise.resolve();
  initNativeBridge(vi.fn(), vi.fn());
  expect(addListener).toHaveBeenCalledTimes(2);
});
it('attaches only once and dispatches to the latest callbacks', async () => {
  addListener.mockResolvedValue({ remove: vi.fn() });
  keepAlive.mockResolvedValue(undefined);
  const { initNativeBridge } = await import('../NativeBridge');
  initNativeBridge(vi.fn(), vi.fn());
  const pause = vi.fn(), resume = vi.fn();
  initNativeBridge(pause, resume);
  expect(addListener).toHaveBeenCalledTimes(1);
  const listener = addListener.mock.calls[0]?.[1];
  expect(typeof listener).toBe('function');
  listener({ action: 'pause' }); listener({ action: 'resume' });
  expect(pause).toHaveBeenCalledOnce(); expect(resume).toHaveBeenCalledOnce();
});
