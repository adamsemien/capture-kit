/**
 * "Send to receipts" - the one network call Capture Kit makes on purpose,
 * and only when you press the button.
 *
 * Off until you paste an address and a receipts key in Settings. The key
 * lives in chrome.storage.local (this machine only, never synced). What is
 * sent: the capture image, the page's title and its origin (https://site -
 * never the path or query, which can carry an order number or a token).
 * Nothing else: no report, no console or network log.
 *
 * Built for NoBC OS's POST /api/intake/receipts, whose key can add a receipt
 * and read nothing.
 */

export interface ReceiptsConfig {
  /** The app's address, e.g. https://app.thenobadcompany.com */
  endpoint: string;
  key: string;
}

const STORE_KEY = 'receiptsConfig';
const KEY_SHAPE = /^nobc_[A-Za-z0-9_-]{40}$/;
/** The server takes 3 MB; JPEG captures of a receipt are far under it. */
export const MAX_SEND_BYTES = 3 * 1024 * 1024;

/** A usable https origin, or null. Plain http is allowed for localhost only. */
export function normalizeEndpoint(raw: string): string | null {
  try {
    const u = new URL(raw.trim());
    const local = u.hostname === 'localhost' || u.hostname === '127.0.0.1';
    if (u.protocol !== 'https:' && !(local && u.protocol === 'http:')) return null;
    return u.origin;
  } catch {
    return null;
  }
}

export function isReceiptsKey(key: string): boolean {
  return KEY_SHAPE.test(key.trim());
}

/** The origin of the captured page, or null for anything that is not a web page. */
export function pageOrigin(url: string | null | undefined): string | null {
  try {
    const u = new URL(url ?? '');
    return u.protocol === 'https:' || u.protocol === 'http:' ? u.origin : null;
  } catch {
    return null;
  }
}

export type ReceiptBody = { requestId: string; image: string; fileName?: string; pageTitle?: string; pageUrl?: string };

export function receiptBody(input: { requestId: string; mime: string; base64: string; title?: string; url?: string; fileName?: string }): ReceiptBody {
  if (input.mime !== 'image/jpeg' && input.mime !== 'image/png') throw new Error('Only a JPEG or PNG capture can be sent.');
  const bytes = Math.floor((input.base64.length * 3) / 4);
  if (bytes > MAX_SEND_BYTES) throw new Error('This capture is over 3 MB. Capture just the receipt, or use JPEG.');
  return {
    requestId: input.requestId,
    image: input.base64,
    fileName: input.fileName,
    pageTitle: (input.title ?? '').slice(0, 200) || undefined,
    pageUrl: pageOrigin(input.url) ?? undefined,
  };
}

export async function getReceiptsConfig(): Promise<ReceiptsConfig | null> {
  const stored = (await chrome.storage.local.get(STORE_KEY))[STORE_KEY] as Partial<ReceiptsConfig> | undefined;
  const endpoint = normalizeEndpoint(stored?.endpoint ?? '');
  const key = stored?.key?.trim() ?? '';
  return endpoint && isReceiptsKey(key) ? { endpoint, key } : null;
}

/** Saves the address and key; null forgets them. */
export async function saveReceiptsConfig(config: ReceiptsConfig | null): Promise<void> {
  await chrome.storage.local.set({ [STORE_KEY]: config ? { endpoint: config.endpoint, key: config.key.trim() } : null });
}

export type SendOutcome = { ok: true; duplicate: boolean; summary: string } | { ok: false; message: string };

/** The words to show for the server's answer. Pure, so it is tested. */
export function describeAnswer(status: number, data: { error?: string; duplicate?: boolean; vendor?: string | null; totalCents?: number | null }): SendOutcome {
  if (status === 401) return { ok: false, message: 'The receipts key was refused. Make a new one in the app (Settings > API keys) and paste it in Capture Kit settings.' };
  if (status < 200 || status >= 300) return { ok: false, message: data.error ?? `Not sent (${status}).` };
  const amount = typeof data.totalCents === 'number' ? ` $${(data.totalCents / 100).toFixed(2)}` : '';
  const what = data.vendor ? `${data.vendor}${amount}` : 'Receipt';
  return { ok: true, duplicate: Boolean(data.duplicate), summary: data.duplicate ? `${what} was already sent.` : `${what} sent to receipts to sort.` };
}

/** Sends one capture. `requestId` stays the same across retries of the same capture. */
export async function sendReceipt(config: ReceiptsConfig, body: ReceiptBody): Promise<SendOutcome> {
  let res: Response;
  try {
    res = await fetch(`${config.endpoint}/api/intake/receipts`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${config.key}` },
      body: JSON.stringify(body),
      credentials: 'omit',
    });
  } catch {
    return { ok: false, message: 'Could not reach the app. Check your connection and try again.' };
  }
  return describeAnswer(res.status, (await res.json().catch(() => ({}))) as Parameters<typeof describeAnswer>[1]);
}
