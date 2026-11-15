import { byId } from './dom';

export type StatusLevel = 'info' | 'warning' | 'error';

export interface StatusAction {
  label: string;
  run: () => void;
}

export class StatusBar {
  private readonly target = byId('status');
  private readonly actionButton = byId<HTMLButtonElement>('status-action');
  private action: StatusAction | null = null;

  constructor() {
    this.actionButton.addEventListener('click', () => {
      const action = this.action;
      this.clearAction();
      action?.run();
    });
  }

  show(message: string, level: StatusLevel = 'info', action: StatusAction | null = null): void {
    this.target.textContent = message;
    this.target.className = `status ${level === 'info' ? '' : level}`;
    this.target.title = message;
    this.action = action;
    this.actionButton.hidden = !action;
    this.actionButton.textContent = action?.label ?? '';
  }

  private clearAction(): void {
    this.action = null;
    this.actionButton.hidden = true;
  }

  readonly progress = (message: string) => this.show(message);
}

export function renderCommit(): void {
  if (!__COMMIT__) return;
  const link = byId<HTMLAnchorElement>('commit');
  link.href = `https://github.com/alexkander/eclipse-weather/commit/${__COMMIT__}`;
  link.target = '_blank';
  link.rel = 'noopener noreferrer';
  link.title = 'Commit this version was built from';
  link.textContent = __COMMIT__.slice(0, 7);
  link.hidden = false;
}
