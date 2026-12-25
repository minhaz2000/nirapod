/**
 * The service worker's family notifications (public/sw.js), run in a fake worker scope: the push shows an
 * "Open" action and a deep link; a tap on the body or on "Open" closes the notification and opens the item —
 * focusing an open app window (and telling it which item) or opening the deep link in a new window.
 */
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { describe, expect, it, vi } from 'vitest';

type Handler = (e: Record<string, unknown>) => void;

function loadWorker(windows: Array<{ url: string }> = []) {
  const handlers: Record<string, Handler> = {};
  const shown: Array<{ title: string; opts: Record<string, unknown> }> = [];
  const wins = windows.map((w) => ({
    url: w.url,
    focus: vi.fn(async function (this: unknown) {
      return this;
    }),
    navigate: vi.fn(async (u: string) => ({ url: u })),
    postMessage: vi.fn(),
  }));
  const openWindow = vi.fn(async () => null);
  const store = new Map<string, string>();
  const cache = {
    match: async (k: string) => (store.has(k) ? { json: async () => JSON.parse(store.get(k)!) } : undefined),
    put: async (k: string, r: Response) => void store.set(k, await r.text()),
    addAll: async () => undefined,
    keys: async () => [],
  };
  const self = {
    addEventListener: (type: string, fn: Handler) => (handlers[type] = fn),
    clients: { matchAll: async () => wins, openWindow, claim: async () => undefined },
    registration: { showNotification: async (title: string, opts: Record<string, unknown>) => void shown.push({ title, opts }) },
    skipWaiting: () => undefined,
    location: { origin: 'https://nirapod.test' },
  };
  runInNewContext(readFileSync('public/sw.js', 'utf8'), { self, caches: { open: async () => cache, keys: async () => [], delete: async () => true }, URL, Response, fetch, console });
  async function fire(type: string, event: Record<string, unknown>) {
    let p: Promise<unknown> = Promise.resolve();
    handlers[type]!({ ...event, waitUntil: (x: Promise<unknown>) => (p = x) });
    await p;
  }
  return { fire, shown, wins, openWindow };
}

const texts = { type: 'family-texts', title: 'নিরাপদ — পরিবার', body: 'b', urgentTitle: 'u', urgentBody: 'ub', voiceBody: 'পরিবার থেকে একটি ভয়েস বার্তা এসেছে। শুনতে চাপুন।', messageBody: 'm', open: 'খুলুন', locale: 'bn' };

describe('family push notifications', () => {
  it('a voice push shows the voice text, an "Open" action and a deep link to that item', async () => {
    const w = loadWorker();
    await w.fire('message', { data: texts });
    await w.fire('push', { data: { json: () => ({ t: 'new', urgent: false, id: 'item_ABC123', k: 'voice' }) } });
    expect(w.shown).toHaveLength(1);
    expect(w.shown[0]!.opts.body).toBe(texts.voiceBody);
    expect(w.shown[0]!.opts.actions).toEqual([{ action: 'open', title: 'খুলুন' }]);
    expect(w.shown[0]!.opts.data).toEqual({ url: '/bn/family?item=item_ABC123', id: 'item_ABC123', kind: 'voice' });
  });

  for (const action of ['', 'open']) {
    it(`tap (${action || 'body'}) with no window open: closes it and opens the deep link`, async () => {
      const w = loadWorker();
      const close = vi.fn();
      await w.fire('notificationclick', { action, notification: { close, data: { url: '/bn/family?item=item_ABC123', id: 'item_ABC123', kind: 'voice' } } });
      expect(close).toHaveBeenCalled();
      expect(w.openWindow).toHaveBeenCalledWith('/bn/family?item=item_ABC123');
    });

    it(`tap (${action || 'body'}) with the Family page open: focuses it and tells it to open the item`, async () => {
      const w = loadWorker([{ url: 'https://nirapod.test/bn/family' }]);
      const close = vi.fn();
      await w.fire('notificationclick', { action, notification: { close, data: { url: '/bn/family?item=item_ABC123', id: 'item_ABC123', kind: 'voice' } } });
      expect(close).toHaveBeenCalled();
      expect(w.wins[0]!.focus).toHaveBeenCalled();
      expect(w.wins[0]!.postMessage).toHaveBeenCalledWith({ type: 'family-open', id: 'item_ABC123', kind: 'voice' });
      expect(w.openWindow).not.toHaveBeenCalled();
    });
  }

  it('tap with the app open on another page: focuses it and moves it to the deep link', async () => {
    const w = loadWorker([{ url: 'https://nirapod.test/bn/diabetes' }]);
    await w.fire('notificationclick', { action: '', notification: { close: vi.fn(), data: { url: '/bn/family?item=item_X', id: 'item_X', kind: 'voice' } } });
    expect(w.wins[0]!.focus).toHaveBeenCalled();
    expect(w.wins[0]!.navigate).toHaveBeenCalledWith('/bn/family?item=item_X');
  });

  it('an old notification without data still opens the Family page; a bad id is not put in the URL', async () => {
    const w = loadWorker();
    await w.fire('notificationclick', { action: '', notification: { close: vi.fn(), data: undefined } });
    expect(w.openWindow).toHaveBeenCalledWith('/bn/family');
    await w.fire('push', { data: { json: () => ({ t: 'new', id: '../../evil', k: 'voice' }) } });
    expect((w.shown[0]!.opts.data as { url: string }).url).toBe('/bn/family');
  });
});
