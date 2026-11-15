import type { Session } from '../types';
import { element } from './dom';

const NARROW_WIDTH = 760;
const VIEWPORT_MARGIN = 8;

export interface SessionPickerHost {
  list(): Promise<Session[]>;
  activeId(): string | null;
  isDirty(): boolean;
  activeName(): string;
  save(): Promise<void>;
  switchTo(id: string): Promise<void>;
  createNew(): Promise<void>;
  remove(id: string): Promise<void>;
  isBusy(): boolean;
  startImport(): void;
  report(error: unknown): void;
}

type PendingAction = { label: string; run: () => Promise<void> };

export class SessionPicker {
  private readonly panel = element('div', { className: 'session-picker', id: 'session-picker-panel' });
  private sessions: Session[] = [];
  private pending: PendingAction | null = null;
  private confirmDeleteId: string | null = null;
  private working = false;

  constructor(
    private readonly button: HTMLButtonElement,
    private readonly host: SessionPickerHost,
  ) {
    this.panel.hidden = true;
    this.panel.setAttribute('role', 'dialog');
    this.panel.setAttribute('aria-label', 'Saved sessions');
    document.body.append(this.panel);
    button.setAttribute('aria-haspopup', 'dialog');
    button.setAttribute('aria-expanded', 'false');
    button.setAttribute('aria-controls', this.panel.id);
    button.addEventListener('click', () => (this.isOpen ? this.close() : this.run(() => this.open())));
    this.panel.addEventListener('keydown', (event) => this.onKeydown(event));
    document.addEventListener('pointerdown', (event) => {
      const target = event.target as Node;
      if (this.isOpen && !this.panel.contains(target) && !this.button.contains(target)) this.close(false);
    });
    addEventListener('resize', () => {
      if (this.isOpen) this.position();
    });
  }

  private get isOpen(): boolean {
    return !this.panel.hidden;
  }

  private run(task: () => Promise<void>): void {
    task().catch((error: unknown) => {
      this.working = false;
      this.host.report(error);
      if (this.isOpen) this.render();
    });
  }

  async open(): Promise<void> {
    this.pending = null;
    this.confirmDeleteId = null;
    await this.refresh();
    this.panel.hidden = false;
    this.button.setAttribute('aria-expanded', 'true');
    this.position();
    this.focusables()[this.activeIndex()]?.focus();
  }

  close(restoreFocus = true): void {
    if (!this.isOpen) return;
    this.panel.hidden = true;
    this.button.setAttribute('aria-expanded', 'false');
    if (restoreFocus) this.button.focus();
  }

  private async refresh(): Promise<void> {
    this.sessions = (await this.host.list()).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    this.render();
  }

  private position(): void {
    const rect = this.button.getBoundingClientRect();
    const top = rect.bottom + 4;
    if (innerWidth <= NARROW_WIDTH) {
      Object.assign(this.panel.style, { left: '0px', right: '0px', width: 'auto', top: `${top}px` });
      return;
    }
    const width = this.panel.getBoundingClientRect().width;
    const left = Math.max(VIEWPORT_MARGIN, Math.min(rect.left, innerWidth - width - VIEWPORT_MARGIN));
    Object.assign(this.panel.style, { left: `${left}px`, right: 'auto', width: '', top: `${top}px` });
  }

  private activeIndex(): number {
    const index = this.sessions.findIndex((session) => session.id === this.host.activeId());
    return index >= 0 ? index + 1 : 0;
  }

  private focusables(): HTMLButtonElement[] {
    return [...this.panel.querySelectorAll<HTMLButtonElement>('[data-nav]:not(:disabled)')];
  }

  private onKeydown(event: KeyboardEvent): void {
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      this.close();
      return;
    }
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    event.stopPropagation();
    const items = this.focusables();
    if (!items.length) return;
    const current = items.indexOf(document.activeElement as HTMLButtonElement);
    const next =
      event.key === 'Home'
        ? 0
        : event.key === 'End'
          ? items.length - 1
          : (current + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length;
    items[next].focus();
  }

  private request(action: PendingAction): void {
    if (this.host.isDirty()) {
      this.pending = action;
      this.confirmDeleteId = null;
      this.render();
      this.panel.querySelector<HTMLButtonElement>('.picker-choice button')?.focus();
      return;
    }
    this.run(() => this.perform(action.run));
  }

  private async perform(task: () => Promise<void>): Promise<void> {
    this.working = true;
    this.render();
    await task();
    this.working = false;
    this.pending = null;
    this.close();
  }

  syncBusy(): void {
    if (this.isOpen) this.render();
  }

  private render(): void {
    const activeId = this.host.activeId();
    const newButton = element('button', {
      type: 'button',
      className: 'picker-new',
      textContent: '+ New session',
      disabled: this.working,
    });
    newButton.dataset.nav = '';
    newButton.addEventListener('click', () => this.request({ label: 'create a new session', run: () => this.host.createNew() }));

    const importButton = element('button', {
      type: 'button',
      className: 'picker-import',
      textContent: 'Import…',
      title: 'Import backups or day files into this session',
      disabled: this.working || this.host.isBusy(),
    });
    importButton.dataset.nav = '';
    importButton.addEventListener('click', () => {
      this.close(false);
      this.host.startImport();
    });

    const children: HTMLElement[] = [element('div', { className: 'picker-head' }, [newButton, importButton])];
    if (this.pending) children.push(this.renderChoice(this.pending));
    children.push(
      element(
        'ul',
        { className: 'picker-list' },
        this.sessions.map((session) => this.renderRow(session, session.id === activeId)),
      ),
    );
    this.panel.replaceChildren(...children);
  }

  private renderChoice(action: PendingAction): HTMLElement {
    const saveAndGo = element('button', { type: 'button', className: 'primary', textContent: 'Save and switch' });
    const discard = element('button', { type: 'button', textContent: 'Discard changes and switch' });
    const cancel = element('button', { type: 'button', textContent: 'Cancel' });
    [saveAndGo, discard, cancel].forEach((button) => {
      button.dataset.nav = '';
      button.disabled = this.working;
    });
    saveAndGo.addEventListener('click', () =>
      this.run(() =>
        this.perform(async () => {
          await this.host.save();
          await action.run();
        }),
      ),
    );
    discard.addEventListener('click', () => this.run(() => this.perform(action.run)));
    cancel.addEventListener('click', () => {
      this.pending = null;
      this.render();
      this.focusables()[this.activeIndex()]?.focus();
    });
    return element('div', { className: 'picker-choice', role: 'alert' }, [
      element('p', {
        textContent: `"${this.host.activeName()}" has unsaved changes. Before you ${action.label}:`,
      }),
      element('div', { className: 'picker-choice-buttons' }, [saveAndGo, discard, cancel]),
    ]);
  }

  private renderRow(session: Session, active: boolean): HTMLElement {
    if (this.confirmDeleteId === session.id) {
      const yes = element('button', { type: 'button', className: 'danger', textContent: 'Yes' });
      const no = element('button', { type: 'button', textContent: 'No' });
      yes.dataset.nav = '';
      no.dataset.nav = '';
      yes.addEventListener('click', () =>
        this.run(async () => {
          await this.host.remove(session.id);
          this.confirmDeleteId = null;
          await this.refresh();
          this.focusables()[this.activeIndex()]?.focus();
        }),
      );
      no.addEventListener('click', () => {
        this.confirmDeleteId = null;
        this.render();
      });
      queueMicrotask(() => no.focus());
      return element('li', { className: 'picker-row confirm' }, [
        element('span', { textContent: `Delete "${session.name}"?` }),
        yes,
        no,
      ]);
    }
    const pinCount = session.pins.length;
    const main = element('button', { type: 'button', className: 'picker-main', disabled: this.working }, [
      element('span', { className: 'picker-name' }, [
        element('b', { textContent: session.name }),
        ...(active ? [element('span', { className: 'picker-active', textContent: 'active' })] : []),
      ]),
      element('span', {
        className: 'picker-meta',
        textContent: `${session.rangeFrom} – ${session.rangeTo} · ${pinCount} pin${pinCount === 1 ? '' : 's'} · updated ${session.updatedAt.slice(0, 10)} ${session.updatedAt.slice(11, 16)} UTC`,
      }),
    ]);
    main.dataset.nav = '';
    if (active) main.setAttribute('aria-current', 'true');
    main.addEventListener('click', () => {
      if (active) {
        this.close();
        return;
      }
      this.request({ label: `switch to "${session.name}"`, run: () => this.host.switchTo(session.id) });
    });
    const onlyOne = this.sessions.length <= 1;
    const remove = element('button', {
      type: 'button',
      className: 'picker-delete',
      textContent: '✕',
      disabled: active || onlyOne || this.working,
      title: active ? 'The active session cannot be deleted' : `Delete "${session.name}"`,
    });
    remove.setAttribute('aria-label', active ? 'The active session cannot be deleted' : `Delete session ${session.name}`);
    remove.addEventListener('click', () => {
      this.confirmDeleteId = session.id;
      this.pending = null;
      this.render();
    });
    return element('li', { className: `picker-row${active ? ' active' : ''}` }, [main, remove]);
  }
}
