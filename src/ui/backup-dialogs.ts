import { describeError } from '../api/http';
import { applyImport, importAsNewSession, planImport, type ImportCounts, type ImportPlan, type ImportResult } from '../io/import';
import { byId, element } from './dom';
import type { StatusBar } from './status';

const CONFLICT_LIST_LIMIT = 40;

function counts(label: string, value: ImportCounts): string {
  return `${label}: added ${value.added}, overwritten ${value.overwritten}, skipped ${value.skipped}`;
}

function plural(count: number, word: string): string {
  return `${count} ${word}${count === 1 ? '' : 's'}`;
}

export class BackupDialogs {
  private readonly importDialog = byId<HTMLDialogElement>('import-dialog');

  constructor(
    private readonly status: StatusBar,
    private readonly onImported: (result: ImportResult) => Promise<void>,
    private readonly activeSessionName: () => string,
    private readonly onImportedAsSession: (name: string) => Promise<void>,
  ) {}

  async openImport(files: File[]): Promise<void> {
    if (!files.length) return;
    this.status.show(`Reading ${plural(files.length, 'file')}…`);
    const plan = await planImport(files);
    this.status.show('');
    this.renderImport(plan);
    this.importDialog.showModal();
  }

  private renderImport(plan: ImportPlan): void {
    const fileLines = plan.files.map((file) =>
      element('li', {
        textContent: `${file.fileName} · ${file.kind}${file.session ? ` · session "${file.session.name}"` : ''} · ${plural(new Set(file.forecasts.map((record) => record.day)).size, 'day')}, ${plural(file.forecasts.length, 'day × province entry')}, ${plural(file.pins.length, 'pin')}`,
      }),
    );
    const failureLines = plan.failures.map((failure) =>
      element('li', { className: 'error-text', textContent: `${failure.fileName}: ${failure.message}` }),
    );
    const totals = element('p', {
      className: 'dialog-summary',
      textContent: `${plural(plan.dayCount, 'day')} (${plural(plan.forecasts.length, 'day × province entry')}), ${plural(plan.provinces.length, 'province')}, ${plural(plan.pins.length, 'pin')}.`,
    });

    const conflictLines = [
      ...plan.conflictingForecasts.map((record) => `${record.day} · ${record.provinceName}`),
      ...plan.conflictingPins.map(({ incoming, existing }) =>
        existing.id === incoming.id
          ? `Pin ${incoming.name ?? `${incoming.lat}, ${incoming.lon}`} (same id)`
          : `Pin ${incoming.name ?? `${incoming.lat}, ${incoming.lon}`} (same position as ${existing.name ?? 'an existing pin'})`,
      ),
    ];
    const hasConflicts = conflictLines.length > 0;
    const overwrite = element('input', { type: 'checkbox' });
    const conflictSection = hasConflicts
      ? element('div', { className: 'dialog-conflicts' }, [
          element('p', {
            textContent: `Already in this browser: ${plural(plan.conflictingForecasts.length, 'day × province entry')} and ${plural(plan.conflictingPins.length, 'pin')}.`,
          }),
          element(
            'ul',
            {},
            [
              ...conflictLines.slice(0, CONFLICT_LIST_LIMIT).map((line) => element('li', { textContent: line })),
              ...(conflictLines.length > CONFLICT_LIST_LIMIT
                ? [element('li', { className: 'muted', textContent: `and ${conflictLines.length - CONFLICT_LIST_LIMIT} more` })]
                : []),
            ],
          ),
          element('label', { className: 'dialog-check' }, [
            overwrite,
            'Overwrite existing data (otherwise conflicting items are skipped and only new ones are added)',
          ]),
        ])
      : element('p', { className: 'muted small', textContent: 'No conflicts with the data in this browser.' });

    const nothingToImport = plan.forecasts.length === 0 && plan.pins.length === 0 && plan.provinces.length === 0;
    const importButton = element('button', {
      className: 'primary',
      textContent: 'Import',
      type: 'button',
      disabled: nothingToImport,
    });
    const cancelButton = element('button', { textContent: 'Cancel', type: 'button' });
    cancelButton.addEventListener('click', () => this.importDialog.close());
    importButton.addEventListener('click', () => {
      importButton.disabled = true;
      cancelButton.disabled = true;
      applyImport(plan, overwrite.checked)
        .then(async (result) => {
          this.importDialog.close();
          await this.onImported(result);
          const failed = plan.failures.length ? ` ${plural(plan.failures.length, 'file')} could not be read.` : '';
          this.status.show(
            `Import done. ${counts('Days', result.forecasts)}. ${counts('Pins', result.pins)}.${failed}`,
            plan.failures.length ? 'warning' : 'info',
          );
        })
        .catch((error: unknown) => {
          console.error(error);
          totals.textContent = `Import failed: ${describeError(error)}`;
          cancelButton.disabled = false;
        });
    });

    this.importDialog.replaceChildren(
      element('h2', { textContent: 'Import' }),
      element('p', {
        className: 'muted small',
        textContent: `Pins are merged into the current session "${this.activeSessionName()}"; press Save afterwards to keep them in it. Forecasts go to the shared store.`,
      }),
      element('ul', { className: 'dialog-files' }, [...fileLines, ...failureLines]),
      totals,
      conflictSection,
      element('div', { className: 'dialog-buttons' }, [cancelButton, ...this.newSessionButton(plan, overwrite, totals, [importButton, cancelButton]), importButton]),
    );
  }

  private newSessionButton(
    plan: ImportPlan,
    overwrite: HTMLInputElement,
    totals: HTMLElement,
    others: HTMLButtonElement[],
  ): HTMLButtonElement[] {
    const file = plan.files.length === 1 ? plan.files[0] : null;
    if (!file?.session) return [];
    const button = element('button', {
      type: 'button',
      textContent: 'Import as new session',
      title: `Create a separate session "${file.session.name}" with this file's pins and settings; the current session is not changed`,
    });
    button.addEventListener('click', () => {
      [button, ...others].forEach((control) => (control.disabled = true));
      importAsNewSession(file, overwrite.checked)
        .then(async ({ session, result }) => {
          this.importDialog.close();
          await this.onImportedAsSession(session.name);
          this.status.show(
            `Created session "${session.name}" with ${plural(session.pins.length, 'pin')}. ${counts('Days', result.forecasts)}. Open it from the sessions list.`,
          );
        })
        .catch((error: unknown) => {
          console.error(error);
          totals.textContent = `Import failed: ${describeError(error)}`;
          others.at(-1)!.disabled = false;
        });
    });
    return [button];
  }
}
