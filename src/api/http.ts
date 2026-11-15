export class HttpError extends Error {
  constructor(
    readonly status: number,
    readonly body: string,
    url: string,
  ) {
    super(`HTTP ${status} from ${new URL(url).host}`);
    this.name = 'HttpError';
  }
}

export class TimeoutError extends Error {
  constructor(url: string, timeoutMs: number) {
    super(`No answer from ${new URL(url).host} after ${Math.round(timeoutMs / 1000)} s`);
    this.name = 'TimeoutError';
  }
}

export class CancelledError extends Error {
  constructor() {
    super('Cancelled');
    this.name = 'CancelledError';
  }
}

export function throwIfCancelled(signal?: AbortSignal): void {
  if (signal?.aborted) throw new CancelledError();
}

export async function fetchText(
  url: string,
  init: RequestInit = {},
  timeoutMs = 120000,
  cancel?: AbortSignal,
): Promise<string> {
  throwIfCancelled(cancel);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const onCancel = () => controller.abort();
  cancel?.addEventListener('abort', onCancel);
  try {
    const response = await fetch(url, { ...init, signal: controller.signal });
    const body = await response.text();
    if (!response.ok) throw new HttpError(response.status, body, url);
    return body;
  } catch (error) {
    throwIfCancelled(cancel);
    if (controller.signal.aborted) throw new TimeoutError(url, timeoutMs);
    throw error;
  } finally {
    clearTimeout(timer);
    cancel?.removeEventListener('abort', onCancel);
  }
}

export function sleep(ms: number, cancel?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (cancel?.aborted) {
      reject(new CancelledError());
      return;
    }
    const onCancel = () => {
      clearTimeout(timer);
      reject(new CancelledError());
    };
    const timer = setTimeout(() => {
      cancel?.removeEventListener('abort', onCancel);
      resolve();
    }, ms);
    cancel?.addEventListener('abort', onCancel, { once: true });
  });
}

export function describeError(error: unknown): string {
  if (error instanceof HttpError) return `${error.message}: ${error.body.replace(/\s+/g, ' ').slice(0, 160)}`;
  if (error instanceof Error) return error.message;
  return String(error);
}

export type ProgressReporter = (message: string, waitMs?: number) => void;
