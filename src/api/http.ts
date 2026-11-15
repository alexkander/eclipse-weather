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

export async function fetchText(url: string, init: RequestInit = {}, timeoutMs = 120000): Promise<string> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, { ...init, signal: controller.signal });
    const body = await response.text();
    if (!response.ok) throw new HttpError(response.status, body, url);
    return body;
  } catch (error) {
    if (controller.signal.aborted) throw new TimeoutError(url, timeoutMs);
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function describeError(error: unknown): string {
  if (error instanceof HttpError) return `${error.message}: ${error.body.replace(/\s+/g, ' ').slice(0, 160)}`;
  if (error instanceof Error) return error.message;
  return String(error);
}

export type ProgressReporter = (message: string) => void;
