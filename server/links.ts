import { relayLinksSchema, type RelayLinks } from '@/sync/relayApi';
import { HttpError, type FileStore } from './store';

/** A link may send this many messages or uploads at once, then one per `REFILL_MS`; `lan.rs` has the same. */
const BURST = 10;
const REFILL_MS = 500;
const LINKS_FILE = 'links.json';

/** Token bucket: true while the caller stays within its rate. */
function rateLimit(): () => boolean {
  let tokens = BURST;
  let at = Date.now();
  return () => {
    const now = Date.now();
    tokens = Math.min(BURST, tokens + (now - at) / REFILL_MS);
    at = now;
    const allowed = tokens >= 1;
    tokens -= allowed ? 1 : 0;
    return allowed;
  };
}

/** What each link may do per kind; counted by token, as one link can open many sockets and requests. */
export type LinkAction = 'message' | 'upload';

/** The player links the DM pushed (token → view), kept in `links.json` so players get in while the DM is away. */
export class LinkTable {
  private views: Map<string, string>;
  private uploadViews: Set<string>;
  private readonly rates: Record<LinkAction, Map<string, () => boolean>> = { message: new Map(), upload: new Map() };

  private constructor(
    private readonly store: FileStore,
    saved: RelayLinks,
  ) {
    this.views = new Map(Object.entries(saved.links));
    this.uploadViews = new Set(saved.uploads);
  }

  static async load(store: FileStore): Promise<LinkTable> {
    const saved = await store.readText(LINKS_FILE);
    return new LinkTable(store, relayLinksSchema.parse(saved === null ? { links: {} } : JSON.parse(saved)));
  }

  viewOf(token: string): string | undefined {
    return this.views.get(token);
  }

  /** The view `token` shows; refuses the request without a valid one. */
  require(token: string): string {
    const view = this.views.get(token);
    if (view === undefined) {
      throw new HttpError(401, 'missing or withdrawn player link');
    }
    return view;
  }

  mayUpload(view: string): boolean {
    return this.uploadViews.has(view);
  }

  /** True while the link stays within its rate of `action`; the call counts against it. */
  allow(action: LinkAction, token: string): boolean {
    const allowed = this.rates[action].get(token) ?? rateLimit();
    this.rates[action].set(token, allowed);
    return allowed();
  }

  async replace(next: RelayLinks): Promise<void> {
    await this.store.writeText(LINKS_FILE, JSON.stringify(next));
    this.views = new Map(Object.entries(next.links));
    this.uploadViews = new Set(next.uploads);
    for (const rates of Object.values(this.rates)) {
      for (const token of [...rates.keys()].filter((t) => !this.views.has(t))) {
        rates.delete(token);
      }
    }
  }
}
