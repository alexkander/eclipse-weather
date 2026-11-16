import { spanLabel, contiguousSpans, type LoadJob } from '../data/loader';
import { byId, element } from './dom';

export interface LoadProgressActions {
  cancelJob(jobId: number): void;
  cancelAll(): void;
  retry(jobId: number): void;
}

const CANCEL_ICON =
  '<svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M4 4l8 8M12 4l-8 8"/></svg>';

function daysLabel(days: string[]): string {
  return contiguousSpans(days).map(spanLabel).join(', ');
}

function jobName(job: LoadJob): string {
  return job.mode === 'reload' ? `${job.province.name} (reload)` : job.province.name;
}

export function jobProgressText(job: LoadJob): string {
  if (job.state === 'failed') return 'failed';
  if (job.state === 'queued') return 'queued';
  return job.placesTotal ? `${job.placesDone}/${job.placesTotal}` : '…';
}

export class LoadProgress {
  private readonly root = byId('load-progress');
  private readonly current = element('div', { className: 'load-current' });
  private collapsed = false;
  private countdownTimer: number | undefined;
  private running: LoadJob | undefined;

  constructor(private readonly actions: LoadProgressActions) {}

  render(jobs: readonly LoadJob[]): void {
    this.stopCountdown();
    this.root.hidden = jobs.length === 0;
    if (!jobs.length) {
      this.root.replaceChildren();
      return;
    }
    this.running = jobs.find((job) => job.state === 'running');
    const queued = jobs.filter((job) => job.state === 'queued');
    const failed = jobs.filter((job) => job.state === 'failed');
    const title = this.running
      ? `Loading ${jobName(this.running)}`
      : queued.length
        ? 'Starting…'
        : `${failed.length} load${failed.length === 1 ? '' : 's'} failed`;
    const extra = this.running && queued.length ? ` +${queued.length} queued` : '';
    const toggle = element('button', {
      type: 'button',
      className: 'load-toggle',
      textContent: this.collapsed ? 'Show' : 'Hide',
      title: this.collapsed ? 'Show the load details' : 'Hide the load details (loading continues)',
    });
    toggle.setAttribute('aria-expanded', String(!this.collapsed));
    toggle.addEventListener('click', () => {
      this.collapsed = !this.collapsed;
      this.render(jobs);
    });
    const cancelAll = element('button', { type: 'button', className: 'load-cancel-all', textContent: 'Cancel all' });
    cancelAll.addEventListener('click', () => this.actions.cancelAll());
    const head = element('div', { className: 'load-head' }, [
      ...(this.running || queued.length ? [element('span', { className: 'spinner accent' })] : []),
      element('span', { className: 'load-title', textContent: title }),
      element('span', { className: 'load-extra', textContent: extra }),
      toggle,
      ...(this.running || queued.length ? [cancelAll] : []),
    ]);
    const parts: HTMLElement[] = [head];
    if (this.running) {
      const fill = element('div', { className: 'load-bar-fill' });
      fill.style.width = this.running.placesTotal ? `${Math.round((this.running.placesDone / this.running.placesTotal) * 100)}%` : '0%';
      parts.push(element('div', { className: 'load-bar' }, [fill]), this.current);
      this.updateCurrent();
      if (this.running.waitUntil) this.countdownTimer = window.setInterval(() => this.updateCurrent(), 500);
    }
    if (!this.collapsed) {
      const rows = [...jobs.filter((job) => job.state === 'running'), ...queued, ...failed].map((job) => this.jobRow(job));
      parts.push(element('ul', { className: 'load-jobs' }, rows));
    }
    this.root.classList.toggle('collapsed', this.collapsed);
    this.root.replaceChildren(...parts);
  }

  private jobRow(job: LoadJob): HTMLElement {
    const cancel = element('button', {
      type: 'button',
      className: 'icon-button load-job-cancel',
      title: job.state === 'failed' ? `Dismiss ${jobName(job)}` : `Cancel ${jobName(job)}`,
    });
    cancel.setAttribute('aria-label', cancel.title);
    cancel.innerHTML = CANCEL_ICON;
    cancel.addEventListener('click', () => this.actions.cancelJob(job.id));
    const detail =
      job.state === 'failed'
        ? job.error ?? 'failed'
        : job.state === 'running'
          ? `${daysLabel(job.days)} · ${jobProgressText(job)} places`
          : `${daysLabel(job.days)} · queued`;
    const children: (Node | string)[] = [
      element('span', { className: 'load-job-name', textContent: jobName(job) }),
      element('span', { className: 'load-job-detail', textContent: detail, title: detail }),
    ];
    if (job.state === 'failed') {
      const retry = element('button', { type: 'button', className: 'small-button', textContent: 'Retry' });
      retry.addEventListener('click', () => this.actions.retry(job.id));
      children.push(retry);
    }
    children.push(cancel);
    return element('li', { className: `load-job ${job.state}` }, children);
  }

  private updateCurrent(): void {
    const job = this.running;
    if (!job) return;
    const places = job.placesTotal ? `${job.placesDone}/${job.placesTotal} places · ` : '';
    const seconds = job.waitUntil ? Math.max(0, Math.ceil((job.waitUntil - Date.now()) / 1000)) : null;
    this.current.textContent = `${places}${job.message}${seconds !== null ? ` · ${seconds} s` : ''}`;
    if (seconds === 0) this.stopCountdown();
  }

  private stopCountdown(): void {
    if (this.countdownTimer !== undefined) window.clearInterval(this.countdownTimer);
    this.countdownTimer = undefined;
  }
}
