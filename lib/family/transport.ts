import { handleRelay } from './handler';
import { FamilyRelay, MemoryStore } from './relay';

/** How the phone talks to the relay: HTTP in real use, an in-browser relay in demo mode and tests. */
export interface Transport {
  status(): Promise<{ connected: boolean; vapidPublicKey: string | null }>;
  request<T = unknown>(method: 'GET' | 'POST', action: string, auth: string | null, body?: unknown): Promise<T>;
}

export class TransportError extends Error {
  constructor(
    public status: number,
    public code: string,
    /** The relay's error body (e.g. { left } after a wrong 6-digit code). */
    public body: { error?: string; left?: number } = { error: code },
  ) {
    super(code);
  }
}

export class HttpTransport implements Transport {
  constructor(private base = '/api/family') {}
  async status() {
    try {
      const r = await fetch(`${this.base}/status`, { cache: 'no-store' });
      if (!r.ok) return { connected: false, vapidPublicKey: null };
      return (await r.json()) as { connected: boolean; vapidPublicKey: string | null };
    } catch {
      return { connected: false, vapidPublicKey: null };
    }
  }
  async request<T>(method: 'GET' | 'POST', action: string, auth: string | null, body?: unknown): Promise<T> {
    let r: Response;
    try {
      r = await fetch(`${this.base}/${action}`, {
        method,
        cache: 'no-store',
        headers: { ...(auth ? { Authorization: auth } : {}), ...(method === 'POST' ? { 'Content-Type': 'application/json' } : {}) },
        ...(method === 'POST' ? { body: JSON.stringify(body ?? {}) } : {}),
      });
    } catch {
      throw new TransportError(0, 'offline');
    }
    const json = (await r.json().catch(() => ({}))) as { error?: string; left?: number };
    if (!r.ok) throw new TransportError(r.status, json.error ?? 'error', json);
    return json as T;
  }
}

/** Demo mode: the same relay code running in this browser tab, with no server. */
export class MemoryTransport implements Transport {
  readonly relay: FamilyRelay;
  constructor(store = new MemoryStore()) {
    this.relay = new FamilyRelay(store);
  }
  async status() {
    return { connected: true, vapidPublicKey: null };
  }
  async request<T>(method: 'GET' | 'POST', action: string, auth: string | null, body?: unknown): Promise<T> {
    const r = await handleRelay(this.relay, { method, action, authorization: auth, body: method === 'POST' ? JSON.stringify(body ?? {}) : '' });
    if (r.status !== 200) throw new TransportError(r.status, (r.body as { error: string }).error, r.body as { error: string; left?: number });
    return r.body as T;
  }
}
