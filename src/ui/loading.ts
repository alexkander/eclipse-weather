import type { LoadObserver, ProvinceOutcome } from '../data/loader';
import { byId, element } from './dom';

const OUTCOME_MARK: Record<ProvinceOutcome, string> = {
  downloaded: '✓',
  stored: '✓',
  failed: '✗',
  cancelled: '–',
};

export class LoadingOverlay implements LoadObserver {
  private readonly root = byId('load-overlay');
  private readonly title = element('div', { className: 'load-title' });
  private readonly bar = element('div', { className: 'load-bar-fill' });
  private readonly current = element('div', { className: 'load-current' });
  private readonly finished = element('ul', { className: 'load-finished' });
  private readonly cancelButton = element('button', { type: 'button', textContent: 'Cancel' });
  private countdownTimer: number | undefined;
  private total = 0;
  private done = 0;

  constructor(onCancel: () => void) {
    this.cancelButton.addEventListener('click', () => {
      this.cancelButton.disabled = true;
      this.cancelButton.textContent = 'Cancelling…';
      onCancel();
    });
    this.root.replaceChildren(
      element('div', { className: 'load-head' }, [this.title, this.cancelButton]),
      element('div', { className: 'load-bar' }, [this.bar]),
      this.current,
      this.finished,
    );
  }

  open(day: string, total: number): void {
    this.total = total;
    this.done = 0;
    this.finished.replaceChildren();
    this.current.textContent = 'Starting…';
    this.cancelButton.disabled = false;
    this.cancelButton.textContent = 'Cancel';
    this.title.textContent = `Loading ${day}`;
    this.updateBar();
    this.root.hidden = false;
  }

  close(): void {
    this.stopCountdown();
    this.root.hidden = true;
  }

  provinceStarted(name: string, index: number, total: number): void {
    this.title.textContent = `${this.title.textContent?.split(' · ')[0]} · province ${index + 1}/${total}`;
    this.showStep(`${name} · checking saved data…`);
  }

  step(name: string, message: string, waitMs?: number): void {
    this.showStep(`${name} · ${message}`, waitMs);
  }

  provinceFinished(name: string, outcome: ProvinceOutcome, detail?: string): void {
    this.stopCountdown();
    this.done++;
    this.updateBar();
    const item = element('li', { className: `load-${outcome}` }, [
      element('span', { className: 'load-mark', textContent: OUTCOME_MARK[outcome] }),
      `${name}${detail ? ` · ${detail}` : ''}`,
    ]);
    this.finished.append(item);
    this.current.textContent = `${name} · ${detail ?? outcome}`;
  }

  private updateBar(): void {
    this.bar.style.width = this.total ? `${Math.round((this.done / this.total) * 100)}%` : '0%';
  }

  private showStep(text: string, waitMs?: number): void {
    this.stopCountdown();
    this.current.textContent = text;
    if (!waitMs) return;
    const endsAt = Date.now() + waitMs;
    const tick = () => {
      const seconds = Math.max(0, Math.ceil((endsAt - Date.now()) / 1000));
      this.current.textContent = `${text} ${seconds} s left`;
      if (seconds === 0) this.stopCountdown();
    };
    tick();
    this.countdownTimer = window.setInterval(tick, 500);
  }

  private stopCountdown(): void {
    if (this.countdownTimer !== undefined) window.clearInterval(this.countdownTimer);
    this.countdownTimer = undefined;
  }
}
