import { describeError } from '../api/http';
import { randomId } from '../id';
import { OverpassUnavailableError } from '../api/overpass';
import { COLOR_VARIABLES, HOURS_PER_DAY, RANGE, SEED_SESSIONS, type ColorVariable } from '../config';
import { loadSeedSession } from '../data/seed';
import { ensureNeighbors, loadRange, refreshProvinceList, type DaySpan, type RangeLoadResult } from '../data/loader';
import { ECLIPSES, eclipseById, type Eclipse } from '../eclipses/data';
import { sightLine, type SightLine } from '../eclipses/sightline';
import type { ImportResult } from '../io/import';
import { MapView, roundCoordinate, type PinView, type RenderedPlace } from '../map/map-view';
import { downloadSessionBackup } from '../io/export';
import { forecasts, migrateLegacyPins, pins, provinces, sessions, settings, type Settings } from '../store/repository';
import {
  addDays,
  dayStartMs,
  daysBetween,
  formatHour,
  formatUtcTime,
  isIsoDay,
  isoDay,
  isInWindow,
  openMeteoWindow,
  todayUtc,
  weekdayUtc,
  HOUR_MS,
} from '../time';
import type { ForecastRecord, Pin, ProvinceRecord, Session } from '../types';
import { byId, element, option } from './dom';
import { BackupDialogs } from './backup-dialogs';
import { LoadingOverlay } from './loading';
import { PinTooltip } from './pin-tooltip';
import { SessionPicker } from './session-picker';
import { formatValue, windText } from '../map/popups';
import { renderLegend, renderRanking } from './panels';
import { StatusBar, renderCommit } from './status';

const SUN_ICON =
  '<svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><circle cx="8" cy="8" r="3"/><path d="M8 1.5v1.6M8 12.9v1.6M1.5 8h1.6M12.9 8h1.6M3.4 3.4l1.1 1.1M11.5 11.5l1.1 1.1M3.4 12.6l1.1-1.1M11.5 4.5l1.1-1.1"/></svg>';
const MOON_ICON =
  '<svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><path d="M13.5 10.2A5.8 5.8 0 0 1 5.8 2.5a5.8 5.8 0 1 0 7.7 7.7Z" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/></svg>';

function defaultSessionName(isoTime: string): string {
  return `Session ${isoTime.slice(0, 10)} ${isoTime.slice(11, 16)} UTC`;
}

const LOCATE_ICON =
  '<svg viewBox="0 0 16 16" width="1.05em" height="1.05em" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><circle cx="8" cy="8" r="4.5"/><circle cx="8" cy="8" r="1.2" fill="currentColor" stroke="none"/><path d="M8 1v2.2M8 12.8V15M1 8h2.2M12.8 8H15"/></svg>';
const TRASH_ICON =
  '<svg viewBox="0 0 16 16" width="1.05em" height="1.05em" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M2.5 4h11M6.5 4V2.5h3V4M4 4l.7 9.5h6.6L12 4M6.8 6.5v4.5M9.2 6.5v4.5"/></svg>';

export class App {
  private readonly status = new StatusBar();
  private readonly backup = new BackupDialogs(
    this.status,
    (result) => this.afterImport(result),
    () => this.sessionDisplayName(),
    () => this.afterSharedDataChanged(),
  );
  private readonly map: MapView;
  private state: Settings;
  private provinceList: ProvinceRecord[] = [];
  private neighborIds: number[] = [];
  private savedDays = new Map<string, number[]>();
  private rangeDays: string[] = [];
  private rangeRecords = new Map<string, ForecastRecord[]>();
  private records: ForecastRecord[] = [];
  private renderToken = 0;
  private places: RenderedPlace[] = [];
  private pinList: Pin[] = [];
  private selectedPinId: string | null = null;
  private busy = false;
  private session: Session | null = null;
  private savedFlashTimer: number | undefined;

  private readonly ui = {
    rangeFrom: byId<HTMLInputElement>('range-from'),
    rangeTo: byId<HTMLInputElement>('range-to'),
    load: byId<HTMLButtonElement>('load'),
    variable: byId<HTMLSelectElement>('variable'),
    eclipse: byId<HTMLSelectElement>('eclipse'),
    showOutlines: byId<HTMLInputElement>('show-outlines'),
    theme: byId<HTMLButtonElement>('theme'),
    hour: byId<HTMLInputElement>('hour'),
    timeline: byId('hour').parentElement as HTMLElement,
    coverage: byId('coverage'),
    dayTicks: byId('day-ticks'),
    tabs: [...document.querySelectorAll<HTMLButtonElement>('[role="tab"]')],
    hourPrev: byId<HTMLButtonElement>('hour-prev'),
    hourNext: byId<HTMLButtonElement>('hour-next'),
    clock: byId('clock'),
    eclipseHour: byId<HTMLButtonElement>('eclipse-hour'),
    province: byId<HTMLSelectElement>('province'),
    refreshProvinces: byId<HTMLButtonElement>('refresh-provinces'),
    neighbors: byId('neighbors'),
    sessionName: byId<HTMLInputElement>('session-name'),
    sessionSave: byId<HTMLButtonElement>('session-save'),
    sessionPicker: byId<HTMLButtonElement>('session-picker'),
    exportSession: byId<HTMLButtonElement>('export'),
    importFile: byId<HTMLInputElement>('import'),
    daySummary: byId('day-summary'),
    pins: byId('pins'),
    legend: byId('legend'),
    rankingTitle: byId('ranking-title'),
    ranking: byId('ranking'),
  };

  private readonly pinTooltip: PinTooltip;
  private readonly sessionPicker: SessionPicker;

  private constructor(initial: Settings) {
    this.state = initial;
    this.pinTooltip = new PinTooltip(byId('panel-provinces'));
    this.sessionPicker = new SessionPicker(this.ui.sessionPicker, {
      list: () => sessions.all(),
      activeId: () => this.session?.id ?? null,
      isDirty: () => this.isDirty(),
      activeName: () => this.sessionDisplayName(),
      save: () => this.saveSession(),
      switchTo: (id) => this.switchSession(id),
      createNew: () => this.createSession(),
      remove: (id) => this.deleteSession(id),
      isBusy: () => this.busy,
      startImport: () => this.ui.importFile.click(),
      report: (error) => this.status.show(`Something went wrong: ${describeError(error)}`, 'error'),
    });
    this.applyTheme();
    this.map = new MapView(byId('map'), this.variable, {
      onAddPin: (lat, lon, place) => this.guard(() => this.addPin(lat, lon, place)),
      onRemovePin: (pin) => this.guard(() => this.removePin(pin)),
      onPinMoved: (pin, lat, lon) => this.guard(() => this.movePin(pin, lat, lon)),
      onPinSelected: (pin) => this.selectPin(pin.id),
    });
  }

  static async start(): Promise<App> {
    renderCommit();
    await migrateLegacyPins();
    const app = new App(await settings.load());
    app.bindControls();
    await app.initialize();
    return app;
  }

  private get variable(): ColorVariable {
    return COLOR_VARIABLES.find((variable) => variable.key === this.state.variable) ?? COLOR_VARIABLES[0];
  }

  private get sessionEclipse(): Eclipse | undefined {
    return eclipseById(this.state.eclipseId);
  }

  private eclipseOptions(selectedId: string | null | undefined): HTMLOptionElement[] {
    return [
      option('', 'None', !selectedId),
      ...ECLIPSES.map((eclipse) => option(eclipse.id, eclipse.label, eclipse.id === selectedId)),
    ];
  }

  private get day(): string {
    return this.state.day ?? this.rangeDays[0] ?? todayUtc();
  }

  private get range(): DaySpan {
    return { first: this.rangeDays[0], last: this.rangeDays.at(-1)! };
  }

  private get position(): number {
    return Math.max(0, this.rangeDays.indexOf(this.day)) * HOURS_PER_DAY + this.state.hour;
  }

  private get lastPosition(): number {
    return this.rangeDays.length * HOURS_PER_DAY - 1;
  }

  private async update(changes: Partial<Settings>): Promise<void> {
    this.state = { ...this.state, ...changes };
    await settings.save(this.state);
    this.renderSaveState();
  }

  private async initialize(): Promise<void> {
    this.ui.variable.replaceChildren(
      ...COLOR_VARIABLES.map((variable) => option(variable.key, variable.label, variable.key === this.state.variable)),
    );
    this.ui.eclipse.replaceChildren(...this.eclipseOptions(this.state.eclipseId));
    this.ui.showOutlines.checked = this.state.showOutlines;
    this.map.setOutlinesVisible(this.state.showOutlines);
    this.renderTabs();
    this.pinList = await pins.all();
    await this.showStoredProvinces();
    await this.restoreRange();
    await this.renderDay();
    this.renderPins();
    this.map.fitToContent();
    await this.restoreSession();
    this.guard(() => this.runSeeds());
    this.guard(() => (this.provinceList.length ? this.renderNeighbors() : this.loadProvinceList(true)));
  }

  private async showStoredProvinces(): Promise<void> {
    this.provinceList = (await provinces.all()).sort((a, b) => a.name.localeCompare(b.name, 'es'));
    this.renderProvinceSelect();
  }

  private bindControls(): void {
    const ui = this.ui;
    ui.rangeFrom.addEventListener('change', () => this.guard(() => this.changeRangeEnd('from', ui.rangeFrom.value)));
    ui.rangeTo.addEventListener('change', () => this.guard(() => this.changeRangeEnd('to', ui.rangeTo.value)));
    ui.load.addEventListener('click', () => this.guard(() => this.loadSelected()));
    ui.variable.addEventListener('change', () => this.guard(() => this.changeVariable(ui.variable.value)));
    ui.eclipse.addEventListener('change', () => this.guard(() => this.changeEclipse(ui.eclipse.value || null)));
    ui.showOutlines.addEventListener('change', () => {
      this.map.setOutlinesVisible(ui.showOutlines.checked);
      this.guard(() => this.update({ showOutlines: ui.showOutlines.checked }));
    });
    ui.theme.addEventListener('click', () => this.guard(() => this.toggleTheme()));
    ui.hour.addEventListener('input', () => this.guard(() => this.changePosition(Number(ui.hour.value))));
    ui.hourPrev.addEventListener('click', () => this.guard(() => this.changePosition(this.position - 1)));
    ui.hourNext.addEventListener('click', () => this.guard(() => this.changePosition(this.position + 1)));
    ui.eclipseHour.addEventListener('click', () => {
      const slot = this.eclipseSlot();
      if (slot) this.guard(() => this.changeSlot(slot.day, slot.hour));
    });
    ui.tabs.forEach((tab, index) => {
      tab.addEventListener('click', () => this.guard(() => this.selectTab(tab.dataset.tab as Settings['sidebarTab'])));
      tab.addEventListener('keydown', (event) => {
        const target =
          event.key === 'ArrowRight' ? index + 1 : event.key === 'ArrowLeft' ? index - 1 : event.key === 'Home' ? 0 : event.key === 'End' ? ui.tabs.length - 1 : null;
        if (target === null) return;
        event.preventDefault();
        event.stopPropagation();
        const next = ui.tabs[(target + ui.tabs.length) % ui.tabs.length];
        next.focus();
        this.guard(() => this.selectTab(next.dataset.tab as Settings['sidebarTab']));
      });
    });
    ui.province.addEventListener('change', () => this.guard(() => this.changeProvince(Number(ui.province.value) || null)));
    ui.refreshProvinces.addEventListener('click', () => this.guard(() => this.loadProvinceList(true)));
    ui.exportSession.addEventListener('click', () => this.guard(() => this.exportSession()));
    ui.sessionName.addEventListener('input', () => this.guard(() => this.update({ sessionName: ui.sessionName.value })));
    ui.sessionName.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') this.guard(() => this.saveSession());
    });
    ui.sessionSave.addEventListener('click', () => this.guard(() => this.saveSession()));
    ui.importFile.addEventListener('change', () => this.guard(() => this.importFiles()));
    matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => {
      if (!this.state.theme) this.refreshTheme();
    });
    addEventListener('keydown', (event) => {
      if (event.target instanceof HTMLInputElement || event.target instanceof HTMLSelectElement) return;
      if (event.target instanceof Element && event.target.closest('.session-picker')) return;
      if (event.key === 'ArrowRight') this.guard(() => this.changePosition(this.position + 1));
      if (event.key === 'ArrowLeft') this.guard(() => this.changePosition(this.position - 1));
    });
  }

  private resolvedTheme(): 'light' | 'dark' {
    return this.state.theme ?? (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
  }

  private applyTheme(): void {
    const theme = this.resolvedTheme();
    document.documentElement.dataset.resolvedTheme = theme;
    const label = theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme';
    this.ui.theme.setAttribute('aria-label', label);
    this.ui.theme.title = label;
    this.ui.theme.innerHTML = theme === 'dark' ? SUN_ICON : MOON_ICON;
  }

  private refreshTheme(): void {
    this.applyTheme();
    this.map.refreshTheme();
    this.renderPanels();
  }

  private async toggleTheme(): Promise<void> {
    await this.update({ theme: this.resolvedTheme() === 'dark' ? 'light' : 'dark' });
    this.refreshTheme();
  }

  private guard(task: () => Promise<unknown>): void {
    task().catch((error: unknown) => {
      console.error(error);
      this.status.show(`Something went wrong: ${describeError(error)}`, 'error');
    });
  }

  private setBusy(busy: boolean): void {
    this.busy = busy;
    const ui = this.ui;
    [ui.load, ui.rangeFrom, ui.rangeTo, ui.province, ui.refreshProvinces, ui.importFile, ui.exportSession].forEach(
      (control) => (control.disabled = busy),
    );
    this.sessionPicker.syncBusy();
    ui.neighbors.querySelectorAll('input').forEach((input) => (input.disabled = busy));
    ui.load.classList.toggle('loading', busy);
    ui.load.replaceChildren(...(busy ? [element('span', { className: 'spinner' }), 'Loading…'] : ['Load']));
  }

  private async runExclusive(task: () => Promise<void>): Promise<void> {
    if (this.busy) return;
    this.setBusy(true);
    try {
      await task();
    } finally {
      this.setBusy(false);
    }
  }

  private async loadProvinceList(forceNetwork: boolean): Promise<void> {
    this.provinceList = await provinces.all();
    if (forceNetwork || this.provinceList.length === 0) {
      try {
        this.status.show('Downloading the list of Spanish provinces from Overpass…');
        this.provinceList = await refreshProvinceList(this.status.progress);
        this.status.show(`Province list saved: ${this.provinceList.length} provinces.`);
      } catch (error) {
        this.status.show(this.networkErrorMessage('Could not download the province list', error), 'error', {
          label: 'Retry',
          run: () => this.guard(() => this.loadProvinceList(true)),
        });
      }
    }
    this.provinceList.sort((a, b) => a.name.localeCompare(b.name, 'es'));
    this.renderProvinceSelect();
    this.guard(() => this.renderNeighbors());
  }

  private networkErrorMessage(context: string, error: unknown): string {
    if (error instanceof OverpassUnavailableError) {
      return `${context}: every Overpass server failed (${error.failures.join(' · ')}). Saved data and imported files still work.`;
    }
    return `${context}: ${describeError(error)}`;
  }

  private renderProvinceSelect(): void {
    const placeholder = this.provinceList.length ? 'Choose a province…' : 'No provinces saved yet';
    this.ui.province.replaceChildren(
      option('', placeholder, this.state.provinceId === null),
      ...this.provinceList.map((province) =>
        option(String(province.osmId), province.name, province.osmId === this.state.provinceId),
      ),
    );
  }

  private provinceById(osmId: number): ProvinceRecord | undefined {
    return this.provinceList.find((province) => province.osmId === osmId);
  }

  private async renderNeighbors(): Promise<void> {
    const province = this.state.provinceId !== null ? this.provinceById(this.state.provinceId) : undefined;
    this.neighborIds = [];
    if (!province) {
      this.ui.neighbors.replaceChildren();
      return;
    }
    const needsNetwork = !province.neighborIds;
    if (needsNetwork) {
      this.ui.neighbors.replaceChildren(
        element('span', { className: 'muted small', textContent: `Finding the neighbours of ${province.name}…` }),
      );
    }
    const stillSelected = () => this.state.provinceId === province.osmId;
    let neighborIds: number[];
    try {
      neighborIds = await ensureNeighbors(province, this.status.progress);
      province.neighborIds = neighborIds;
      if (!stillSelected()) return;
      if (needsNetwork) this.status.show(`Neighbours of ${province.name} saved: ${neighborIds.length}.`);
    } catch (error) {
      if (!stillSelected()) return;
      this.status.show(this.networkErrorMessage(`Could not find the neighbours of ${province.name}`, error), 'error', {
        label: 'Retry',
        run: () => this.guard(() => this.renderNeighbors()),
      });
      this.ui.neighbors.replaceChildren(
        element('span', { className: 'muted small', textContent: 'Neighbours unavailable. Load still works for the province itself.' }),
      );
      return;
    }
    this.neighborIds = neighborIds;
    this.renderSelectionState();
    const neighbors = this.neighborIds
      .map((id) => this.provinceById(id))
      .filter((neighbor): neighbor is ProvinceRecord => Boolean(neighbor))
      .sort((a, b) => a.name.localeCompare(b.name, 'es'));
    this.ui.neighbors.replaceChildren(
      ...neighbors.map((neighbor) => {
        const checkbox = element('input', {
          type: 'checkbox',
          checked: this.state.neighborIds.includes(neighbor.osmId),
          disabled: this.busy,
        });
        checkbox.addEventListener('change', () => this.guard(() => this.toggleNeighbor(neighbor.osmId, checkbox.checked)));
        return element('label', {}, [checkbox, neighbor.name]);
      }),
    );
  }

  private selectedProvinces(): ProvinceRecord[] {
    if (this.state.provinceId === null) return [];
    const main = this.provinceById(this.state.provinceId);
    const neighbors = this.state.neighborIds
      .filter((id) => this.neighborIds.includes(id))
      .map((id) => this.provinceById(id))
      .filter((province): province is ProvinceRecord => Boolean(province));
    return main ? [main, ...neighbors] : [];
  }

  private async changeProvince(osmId: number | null): Promise<void> {
    await this.update({ provinceId: osmId, neighborIds: [] });
    this.neighborIds = [];
    await this.renderDay();
    this.guard(() => this.renderNeighbors());
  }

  private async toggleNeighbor(osmId: number, checked: boolean): Promise<void> {
    const neighborIds = checked
      ? [...new Set([...this.state.neighborIds, osmId])]
      : this.state.neighborIds.filter((id) => id !== osmId);
    await this.update({ neighborIds });
    this.renderSelectionState();
  }

  private isAllowedDay(day: string): boolean {
    return isInWindow(day, openMeteoWindow()) || this.savedDays.has(day);
  }

  private rangeProblem(from: string, to: string): string | null {
    if (!isIsoDay(from) || !isIsoDay(to)) return 'Choose both a From and a To day.';
    if (from > to) return `From (${from}) must be on or before To (${to}).`;
    const window = openMeteoWindow();
    const refused = [from, to].find((day) => !this.isAllowedDay(day));
    if (refused) {
      return `${refused} is outside the Open-Meteo window (${window.first} – ${window.last}) and has no data stored in this browser.`;
    }
    const length = daysBetween(from, to).length;
    if (length > RANGE.maxDays) return `The range has ${length} days; the limit is ${RANGE.maxDays}.`;
    return null;
  }

  private async restoreRange(): Promise<void> {
    this.savedDays = await forecasts.savedProvinceIdsByDay();
    const { rangeFrom, rangeTo } = this.state;
    if (rangeFrom && rangeTo && !this.rangeProblem(rangeFrom, rangeTo)) {
      await this.setRange(rangeFrom, rangeTo);
      return;
    }
    const today = todayUtc();
    await this.setRange(today, addDays(today, RANGE.defaultDays - 1));
  }

  private async changeRangeEnd(end: 'from' | 'to', value: string): Promise<void> {
    let from = end === 'from' ? value : this.range.first;
    let to = end === 'to' ? value : this.range.last;
    if (isIsoDay(from) && isIsoDay(to) && from > to) {
      if (end === 'from') to = from;
      else from = to;
    }
    const problem = this.rangeProblem(from, to);
    const input = end === 'from' ? this.ui.rangeFrom : this.ui.rangeTo;
    if (problem) {
      input.classList.add('invalid');
      this.status.show(`Range not changed: ${problem}`, 'error');
      this.renderRangeInputs();
      return;
    }
    input.classList.remove('invalid');
    await this.setRange(from, to);
  }

  private async setRange(from: string, to: string): Promise<void> {
    this.rangeDays = daysBetween(from, to);
    const day = this.rangeDays.includes(this.state.day ?? '') ? this.state.day : this.rangeDays.includes(todayUtc()) ? todayUtc() : from;
    await this.update({ rangeFrom: from, rangeTo: to, day });
    this.renderRangeInputs();
    await this.reloadRange();
  }

  private renderRangeInputs(): void {
    const window = openMeteoWindow();
    const saved = [...this.savedDays.keys()].sort();
    const min = [window.first, saved[0]].filter(Boolean).sort()[0];
    const max = [window.last, saved.at(-1)].filter(Boolean).sort().at(-1)!;
    for (const input of [this.ui.rangeFrom, this.ui.rangeTo]) {
      input.min = min;
      input.max = max;
    }
    this.ui.rangeFrom.value = this.range.first;
    this.ui.rangeTo.value = this.range.last;
  }

  private async reloadRange(): Promise<void> {
    this.savedDays = await forecasts.savedProvinceIdsByDay();
    const records = await forecasts.inRange(this.range.first, this.range.last);
    this.rangeRecords = new Map(this.rangeDays.map((day) => [day, records.filter((record) => record.day === day)]));
    this.renderRangeInputs();
    this.renderTimeline();
    await this.renderDay();
  }

  private renderTimeline(): void {
    const slider = this.ui.hour;
    slider.max = String(this.lastPosition);
    slider.value = String(this.position);
    this.ui.timeline.style.setProperty('--steps', String(Math.max(1, this.lastPosition)));
    const count = this.rangeDays.length;
    this.ui.dayTicks.replaceChildren(
      ...this.rangeDays.slice(1).map((_, index) => {
        const tick = element('span');
        tick.style.left = `${((index + 1) / count) * 100}%`;
        return tick;
      }),
    );
    this.renderCoverage();
  }

  private dayCoverage(day: string): { level: 'full' | 'partial' | 'empty'; stored: string[]; missing: string[] } {
    const storedIds = this.savedDays.get(day) ?? [];
    const selected = this.selectedProvinces();
    const name = (osmId: number) => this.provinceById(osmId)?.name ?? String(osmId);
    if (!selected.length) {
      return { level: storedIds.length ? 'full' : 'empty', stored: storedIds.map(name), missing: [] };
    }
    const stored = selected.filter((province) => storedIds.includes(province.osmId)).map((province) => province.name);
    const missing = selected.filter((province) => !storedIds.includes(province.osmId)).map((province) => province.name);
    return { level: missing.length === 0 ? 'full' : stored.length ? 'partial' : 'empty', stored, missing };
  }

  private renderCoverage(): void {
    const labels = { full: 'all selected provinces stored', partial: 'some selected provinces stored', empty: 'no data stored' };
    this.ui.coverage.replaceChildren(
      ...this.rangeDays.map((day, index) => {
        const { level, stored, missing } = this.dayCoverage(day);
        const lines = [
          `${day} ${weekdayUtc(day)} · ${labels[level]}`,
          `Stored: ${stored.join(', ') || 'none'}`,
          ...(missing.length ? [`Missing: ${missing.join(', ')}`] : []),
        ];
        const segment = element('button', {
          type: 'button',
          tabIndex: -1,
          className: `${level}${day === this.day ? ' current' : ''}`,
          title: `${lines.join('\n')}\nClick to jump to 12:00 UTC`,
        });
        segment.setAttribute('aria-label', lines.join('. '));
        segment.addEventListener('click', () => this.guard(() => this.changePosition(index * HOURS_PER_DAY + 12)));
        return segment;
      }),
    );
  }

  private renderSelectionState(): void {
    this.renderCoverage();
    this.renderDaySummary();
  }

  private async selectTab(tab: Settings['sidebarTab']): Promise<void> {
    await this.update({ sidebarTab: tab });
    this.renderTabs();
  }

  private renderTabs(): void {
    for (const tab of this.ui.tabs) {
      const selected = tab.dataset.tab === this.state.sidebarTab;
      tab.setAttribute('aria-selected', String(selected));
      tab.tabIndex = selected ? 0 : -1;
      const panel = byId(tab.getAttribute('aria-controls')!);
      panel.hidden = !selected;
    }
    if (this.state.sidebarTab !== 'provinces') this.pinTooltip.hide();
  }

  private async changeSlot(day: string, hour: number): Promise<void> {
    const index = this.rangeDays.indexOf(day);
    if (index >= 0) await this.changePosition(index * HOURS_PER_DAY + hour);
  }

  private async changePosition(position: number): Promise<void> {
    const clamped = Math.min(this.lastPosition, Math.max(0, Math.round(position)));
    const day = this.rangeDays[Math.floor(clamped / HOURS_PER_DAY)];
    const hour = clamped % HOURS_PER_DAY;
    const dayChanged = day !== this.day;
    await this.update({ day, hour });
    this.ui.hour.value = String(clamped);
    if (dayChanged) {
      this.renderCoverage();
      await this.renderDay();
      return;
    }
    this.map.setHour(hour);
    this.renderClock();
    this.renderPanels();
  }

  private async changeVariable(key: string): Promise<void> {
    await this.update({ variable: key });
    this.map.setVariable(this.variable);
    this.renderPanels();
  }

  private async changeEclipse(eclipseId: string | null): Promise<void> {
    await this.update({ eclipseId });
    this.renderPins();
    this.renderClock();
  }

  private async setPinLine(pin: Pin, line: boolean): Promise<void> {
    const updated: Pin = { ...pin, line };
    await pins.save(updated);
    this.pinList = this.pinList.map((candidate) => (candidate.id === pin.id ? updated : candidate));
    this.selectedPinId = pin.id;
    this.renderPins();
    this.renderClock();
  }

  private async renderDay(): Promise<void> {
    const token = ++this.renderToken;
    const provinceRecords = new Map((await provinces.all()).map((record) => [record.osmId, record]));
    if (token !== this.renderToken) return;
    this.records = this.rangeRecords.get(this.day) ?? [];
    this.places = this.records.flatMap((record) =>
      record.places.map((place) => ({ ...place, provinceName: record.provinceName })),
    );
    const outlineIds = new Set([
      ...this.records.map((record) => record.provinceId),
      ...this.selectedProvinces().map((province) => province.osmId),
    ]);
    const outlines = [...outlineIds].flatMap((id) => {
      const record = provinceRecords.get(id);
      return record?.outline ? [{ name: record.name, outline: record.outline }] : [];
    });
    this.map.setHour(this.state.hour);
    this.map.setPlaces(this.places);
    this.map.setOutlines(outlines);
    this.renderClock();
    this.renderPanels();
    this.renderSelectionState();
  }

  private renderDaySummary(): void {
    const selected = this.selectedProvinces();
    const parts: string[] = [];
    if (this.records.length) {
      const sources = [...new Set(this.records.map((record) => `${record.source.provider} (${record.source.model})`))];
      parts.push(
        `${this.day}: ${this.records.map((record) => record.provinceName).join(', ')} · ${this.places.length} places · ${sources.join(', ')}`,
      );
    } else {
      parts.push(`${this.day}: nothing saved yet.`);
    }
    if (!selected.length) {
      parts.push('Choose a province to download data.');
    } else {
      const window = openMeteoWindow();
      let storedPairs = 0;
      const downloadable = new Set<string>();
      let outside = 0;
      for (const day of this.rangeDays) {
        const storedIds = this.savedDays.get(day) ?? [];
        for (const province of selected) {
          if (storedIds.includes(province.osmId)) storedPairs++;
          else if (isInWindow(day, window)) downloadable.add(province.name);
          else outside++;
        }
      }
      const total = this.rangeDays.length * selected.length;
      parts.push(`Range ${this.range.first} – ${this.range.last}: ${storedPairs}/${total} day × province pairs stored.`);
      if (downloadable.size) parts.push(`Load will download missing days for: ${[...downloadable].join(', ')}.`);
      if (outside) parts.push(`${outside} pair(s) are outside the Open-Meteo window and can't be downloaded.`);
    }
    this.ui.daySummary.textContent = parts.join(' ');
  }

  private renderClock(): void {
    const hourStart = dayStartMs(this.day) + this.state.hour * HOUR_MS;
    const kind = hourStart < Date.now() ? 'model analysis (past)' : 'forecast';
    this.ui.clock.textContent = `${this.day} ${formatHour(this.state.hour)} · ${kind}`;
    this.ui.hourPrev.disabled = this.position === 0;
    this.ui.hourNext.disabled = this.position === this.lastPosition;
    const slot = this.eclipseSlot();
    this.ui.eclipseHour.hidden = slot === null;
    if (slot) this.ui.eclipseHour.textContent = `Eclipse hour (${slot.day} ${formatHour(slot.hour)})`;
  }

  private eclipseSlot(): { day: string; hour: number } | null {
    const eclipse = this.sessionEclipse;
    const pin =
      this.pinList.find((candidate) => candidate.id === this.selectedPinId) ??
      this.pinList.find((candidate) => candidate.line) ??
      this.pinList[0];
    if (!pin || !eclipse) return null;
    const { maximum } = sightLine(eclipse, pin.lat, pin.lon);
    const nearestHourMs = Math.round(maximum.utcMs / HOUR_MS) * HOUR_MS;
    const day = isoDay(nearestHourMs);
    if (!this.rangeDays.includes(day)) return null;
    return { day, hour: (nearestHourMs - dayStartMs(day)) / HOUR_MS };
  }

  private renderPanels(): void {
    this.pinTooltip?.refresh();
    renderLegend(this.ui.legend, this.variable);
    renderRanking(this.ui.rankingTitle, this.ui.ranking, this.places, this.variable, this.state.hour, (place) =>
      this.map.focusPlace(place),
    );
  }

  private async loadSelected(): Promise<void> {
    await this.runExclusive(async () => {
      const selected = this.selectedProvinces();
      if (!selected.length) {
        this.status.show('Choose a province first.', 'warning');
        return;
      }
      const range = this.range;
      const label = range.first === range.last ? range.first : `${range.first} – ${range.last}`;
      this.status.show(`Loading ${label}…`);
      const cancel = new AbortController();
      const overlay = new LoadingOverlay(() => cancel.abort());
      overlay.open(label, selected.length);
      let result: RangeLoadResult;
      try {
        result = await loadRange(range, selected, overlay, cancel.signal);
      } finally {
        overlay.close();
      }
      this.provinceList = (await provinces.all()).sort((a, b) => a.name.localeCompare(b.name, 'es'));
      await this.reloadRange();
      this.map.fitToContent();
      const messages: string[] = [];
      if (result.downloadedPairs) {
        messages.push(`Downloaded and saved ${result.downloadedPairs} day × province pair(s) for ${result.fromNetwork.join(', ')}.`);
      }
      if (result.storedPairs) messages.push(`${result.storedPairs} pair(s) already saved, no network used.`);
      if (result.outsideWindowPairs) {
        messages.push(`${result.outsideWindowPairs} missing pair(s) are outside the Open-Meteo window and were skipped.`);
      }
      messages.push(...result.warnings);
      result.failures.forEach((failure) => messages.push(`${failure.provinceName} failed: ${failure.message}`));
      if (result.cancelled.length) messages.push(`Cancelled: ${result.cancelled.join(', ')} (finished days are kept).`);
      const level = result.failures.length
        ? 'error'
        : result.warnings.length || result.cancelled.length || result.outsideWindowPairs
          ? 'warning'
          : 'info';
      const retry = result.failures.length ? { label: 'Retry', run: () => this.guard(() => this.loadSelected()) } : null;
      this.status.show(messages.join(' ') || 'Nothing to load.', level, retry);
    });
  }

  private sessionDisplayName(): string {
    return this.state.sessionName?.trim() || this.session?.name || 'Session';
  }

  private workingSession(): Omit<Session, 'id' | 'createdAt' | 'updatedAt'> {
    return {
      name: this.sessionDisplayName(),
      rangeFrom: this.range.first,
      rangeTo: this.range.last,
      provinceId: this.state.provinceId,
      neighborIds: [...this.state.neighborIds].sort((a, b) => a - b),
      variable: this.state.variable,
      eclipseId: this.state.eclipseId,
      day: this.day,
      hour: this.state.hour,
      pins: this.pinList.map((pin) => ({ ...pin })),
    };
  }

  private comparableSession(session: Omit<Session, 'id' | 'createdAt' | 'updatedAt'>): string {
    return JSON.stringify({
      name: session.name,
      rangeFrom: session.rangeFrom,
      rangeTo: session.rangeTo,
      provinceId: session.provinceId,
      neighborIds: [...session.neighborIds].sort((a, b) => a - b),
      variable: session.variable,
      eclipseId: session.eclipseId ?? null,
      pins: [...session.pins]
        .sort((a, b) => a.id.localeCompare(b.id))
        .map((pin) => [pin.id, pin.kind ?? 'map', pin.name ?? null, pin.line, pin.osmNodeId ?? null, pin.lat, pin.lon, pin.createdAt]),
    });
  }

  private isDirty(): boolean {
    return this.session !== null && this.comparableSession(this.workingSession()) !== this.comparableSession(this.session);
  }

  private renderSaveState(): void {
    if (!this.session || !this.rangeDays.length) return;
    const dirty = this.isDirty();
    const button = this.ui.sessionSave;
    button.classList.toggle('dirty', dirty);
    if (dirty && this.savedFlashTimer !== undefined) {
      clearTimeout(this.savedFlashTimer);
      this.savedFlashTimer = undefined;
    }
    if (this.savedFlashTimer === undefined) {
      button.textContent = 'Save';
      button.classList.remove('saved');
    }
    button.setAttribute('aria-label', dirty ? 'Save (unsaved changes)' : 'Save (no unsaved changes)');
    button.title = dirty
      ? `Unsaved changes: save them into session "${this.sessionDisplayName()}"`
      : `Everything is saved in session "${this.sessionDisplayName()}"`;
  }

  private async restoreSession(): Promise<void> {
    const stored = this.state.activeSessionId ? await sessions.get(this.state.activeSessionId) : undefined;
    if (stored) {
      this.session = stored;
      if (this.state.sessionName === null) await this.update({ sessionName: stored.name });
      this.ui.sessionName.value = this.sessionDisplayName();
      this.renderSaveState();
      if (this.isDirty()) {
        this.status.show(
          `Session "${this.sessionDisplayName()}" has unsaved changes from last time, kept as a draft. Press Save to keep them in the session.`,
          'warning',
        );
      }
      return;
    }
    const now = new Date().toISOString();
    const name = this.state.sessionName?.trim() || defaultSessionName(now);
    await this.update({ sessionName: name });
    const created: Session = { id: randomId(), ...this.workingSession(), name, createdAt: now, updatedAt: now };
    await sessions.save(created);
    this.session = created;
    await this.update({ activeSessionId: created.id });
    this.ui.sessionName.value = name;
    this.renderSaveState();
    if (this.pinList.length) {
      this.status.show(`Created session "${name}" with your ${this.pinList.length} existing pin(s).`);
    }
  }

  private async runSeeds(): Promise<void> {
    for (const seed of SEED_SESSIONS) {
      if (this.state.seededSessions.includes(seed.id)) continue;
      try {
        const { session } = await loadSeedSession(seed);
        await this.update({ seededSessions: [...this.state.seededSessions, seed.id] });
        await this.afterSharedDataChanged();
        this.status.show(`Added session "${session.name}". Open it from the sessions list.`);
      } catch (error) {
        console.error(error);
        this.status.show(
          `Could not add the session from ${seed.file}: ${describeError(error)}. It will be tried again on the next start.`,
          'warning',
        );
      }
    }
  }

  private async afterSharedDataChanged(): Promise<void> {
    this.provinceList = (await provinces.all()).sort((a, b) => a.name.localeCompare(b.name, 'es'));
    this.renderProvinceSelect();
    await this.reloadRange();
  }

  private async activateSession(session: Session): Promise<void> {
    this.pinTooltip.hide();
    this.map.closePopup();
    await pins.replaceAll(session.pins);
    this.pinList = [...session.pins].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    this.selectedPinId = null;
    this.session = session;
    this.neighborIds = [];
    await this.update({
      activeSessionId: session.id,
      sessionName: session.name,
      provinceId: session.provinceId,
      neighborIds: session.neighborIds,
      variable: session.variable,
      eclipseId: session.eclipseId ?? null,
      day: session.day,
      hour: session.hour,
    });
    this.ui.sessionName.value = session.name;
    this.ui.variable.value = this.variable.key;
    this.ui.eclipse.replaceChildren(...this.eclipseOptions(this.state.eclipseId));
    this.map.setVariable(this.variable);
    this.renderProvinceSelect();
    this.savedDays = await forecasts.savedProvinceIdsByDay();
    const problem = this.rangeProblem(session.rangeFrom, session.rangeTo);
    if (problem) {
      const today = todayUtc();
      await this.setRange(today, addDays(today, RANGE.defaultDays - 1));
      this.status.show(`Session "${session.name}": its range can't be used (${problem}) Showing today instead.`, 'warning');
    } else {
      await this.setRange(session.rangeFrom, session.rangeTo);
    }
    this.renderPins();
    this.map.fitToContent();
    this.guard(() => this.renderNeighbors());
  }

  private async switchSession(id: string): Promise<void> {
    const target = await sessions.get(id);
    if (!target) throw new Error('That session no longer exists');
    await this.activateSession(target);
    this.status.show(`Switched to session "${target.name}".`);
  }

  private async createSession(): Promise<void> {
    const now = new Date().toISOString();
    const created: Session = {
      id: randomId(),
      ...this.workingSession(),
      name: defaultSessionName(now),
      pins: [],
      createdAt: now,
      updatedAt: now,
    };
    await sessions.save(created);
    await this.activateSession(created);
    this.status.show(`Created session "${created.name}", keeping the current range and provinces.`);
  }

  private async deleteSession(id: string): Promise<void> {
    if (id === this.session?.id) throw new Error('The active session cannot be deleted');
    if ((await sessions.all()).length <= 1) throw new Error('At least one session must remain');
    const target = await sessions.get(id);
    await sessions.remove(id);
    this.status.show(`Deleted session "${target?.name ?? id}".`);
  }

  private async saveSession(): Promise<void> {
    if (!this.session) return;
    const updated: Session = { ...this.session, ...this.workingSession(), updatedAt: new Date().toISOString() };
    await sessions.save(updated);
    this.session = updated;
    this.ui.sessionName.value = updated.name;
    await this.update({ sessionName: updated.name });
    const button = this.ui.sessionSave;
    if (this.savedFlashTimer !== undefined) clearTimeout(this.savedFlashTimer);
    button.textContent = 'Saved';
    button.classList.add('saved');
    this.savedFlashTimer = window.setTimeout(() => {
      this.savedFlashTimer = undefined;
      this.renderSaveState();
    }, 2000);
    this.status.show(`Saved session "${updated.name}".`);
  }

  private async exportSession(): Promise<void> {
    const working = this.workingSession();
    const { backup, fileName } = await downloadSessionBackup({
      session: {
        name: working.name,
        range: { from: working.rangeFrom, to: working.rangeTo },
        provinceId: working.provinceId,
        neighborIds: working.neighborIds,
        variable: working.variable,
        eclipseId: working.eclipseId ?? null,
      },
      pins: working.pins,
    });
    const entries = backup.days.reduce((sum, day) => sum + day.provinces.length, 0);
    const unsaved = this.isDirty() ? ' It includes the unsaved changes; press Save to keep them in the session too.' : '';
    this.status.show(
      `Exported ${fileName}: ${backup.days.length} day(s), ${entries} day × province entr${entries === 1 ? 'y' : 'ies'}, ${backup.pins.length} pin(s).${unsaved}`,
    );
  }

  private async importFiles(): Promise<void> {
    const files = [...(this.ui.importFile.files ?? [])];
    this.ui.importFile.value = '';
    await this.backup.openImport(files);
  }

  private async afterImport(result: ImportResult): Promise<void> {
    this.provinceList = (await provinces.all()).sort((a, b) => a.name.localeCompare(b.name, 'es'));
    this.renderProvinceSelect();
    this.pinList = await pins.all();
    this.renderPins();
    this.savedDays = await forecasts.savedProvinceIdsByDay();
    const imported = [...result.days].sort();
    const touchesRange = imported.some((day) => this.rangeDays.includes(day));
    if (imported.length && !touchesRange && !this.rangeProblem(imported[0], imported.at(-1)!)) {
      await this.setRange(imported[0], imported.at(-1)!);
      this.status.show(`Range moved to the imported days: ${imported[0]} – ${imported.at(-1)}.`);
    } else {
      await this.reloadRange();
    }
    this.map.fitToContent();
    this.renderClock();
  }

  private async addPin(lat: number, lon: number, place?: { name: string; osmNodeId: number | null }): Promise<void> {
    this.map.closePopup();
    const latitude = roundCoordinate(lat);
    const longitude = roundCoordinate(lon);
    if (this.pinList.some((pin) => pin.lat === latitude && pin.lon === longitude)) return;
    const pin: Pin = {
      id: randomId(),
      kind: place ? 'place' : 'map',
      ...(place ? { name: place.name } : {}),
      ...(place && place.osmNodeId !== null ? { osmNodeId: place.osmNodeId } : {}),
      line: false,
      lat: latitude,
      lon: longitude,
      createdAt: new Date().toISOString(),
    };
    await pins.save(pin);
    this.pinList.push(pin);
    this.selectedPinId = pin.id;
    this.renderPins();
    this.renderClock();
  }

  private async movePin(pin: Pin, lat: number, lon: number): Promise<void> {
    const moved = { ...pin, lat: roundCoordinate(lat), lon: roundCoordinate(lon) };
    await pins.save(moved);
    this.pinList = this.pinList.map((candidate) => (candidate.id === pin.id ? moved : candidate));
    this.selectedPinId = pin.id;
    this.renderPins();
    this.renderClock();
  }

  private async removePin(pin: Pin): Promise<void> {
    this.map.closePopup();
    await pins.remove(pin.id);
    this.pinList = this.pinList.filter((candidate) => candidate.id !== pin.id);
    if (this.selectedPinId === pin.id) this.selectedPinId = null;
    this.renderPins();
    this.renderClock();
  }

  private selectPin(id: string): void {
    this.selectedPinId = id;
    this.renderPins();
    this.renderClock();
  }

  private pinName(pin: Pin): string {
    return pin.name ?? `${pin.lat.toFixed(5)}, ${pin.lon.toFixed(5)}`;
  }

  private lineDetails(pin: Pin, eclipse: Eclipse | undefined, line: SightLine | null): string[] {
    if (!pin.line) return ['No line (turn on Line to draw it)'];
    if (!eclipse || !line) return ['Select an eclipse to draw the line'];
    const { maximum } = line;
    if (!maximum.visible) {
      return [
        `${eclipse.label}: not visible here (Sun alt ${maximum.sunAltitudeDeg.toFixed(1)}°, magnitude ${maximum.magnitude.toFixed(3)})`,
      ];
    }
    const kind = maximum.insideCentralPath ? eclipse.type : 'partial';
    return [
      `${eclipse.label} · max ${formatUtcTime(maximum.utcMs)}`,
      `Sun az ${maximum.sunAzimuthDeg.toFixed(1)}° · alt ${maximum.sunAltitudeDeg.toFixed(1)}° · ${kind}, magnitude ${maximum.magnitude.toFixed(3)}`,
      `Line ${line.towardsSunKm} km towards the Sun · ${line.awayFromSunKm} km behind`,
    ];
  }

  private pinTooltipContent(pin: Pin, eclipseLines: string[]): (Node | string)[] {
    const kind = pin.kind === 'place' ? 'Place pin' : 'Map pin';
    const lines: string[] = [`${pin.lat.toFixed(5)}, ${pin.lon.toFixed(5)}`];
    lines.push(...eclipseLines.filter((line) => !line.startsWith(`${pin.lat.toFixed(5)},`)));
    if (pin.kind === 'place') {
      const place = this.map.placeForPin(pin);
      const hour = this.state.hour;
      const variable = this.variable;
      if (place) {
        lines.push(
          `${this.day} ${formatHour(hour)} · ${variable.label}: ${formatValue(place, variable.key, hour, variable.unit)}`,
          `Temperature ${formatValue(place, 'temperature_2m', hour, '°C')} · wind ${windText(place, hour)}`,
        );
      } else {
        lines.push(`No forecast for this place on ${this.day}`);
      }
    }
    return [
      element('div', { className: 'pin-tooltip-title' }, [
        element('span', { className: 'muted', textContent: `${kind} · ` }),
        element('b', { textContent: this.pinName(pin) }),
      ]),
      ...lines.map((line) => element('div', { textContent: line })),
    ];
  }

  private pinViews(): PinView[] {
    return this.pinList.map((pin) => {
      const eclipse = this.sessionEclipse;
      const line = pin.line && eclipse ? sightLine(eclipse, pin.lat, pin.lon) : null;
      const coordinates = `${pin.lat.toFixed(5)}, ${pin.lon.toFixed(5)}`;
      return {
        pin,
        line,
        label: this.pinName(pin),
        details: [...(pin.name ? [coordinates] : []), ...this.lineDetails(pin, eclipse, line)],
      };
    });
  }

  private renderPins(): void {
    const views = this.pinViews();
    this.map.setPins(views);
    this.ui.pins.replaceChildren(
      ...views.map(({ pin, line }) => {
        const details = this.lineDetails(pin, this.sessionEclipse, line);
        const locate = element('button', { type: 'button', className: 'icon-button pin-icon', title: 'Locate on map' });
        locate.setAttribute('aria-label', 'Locate on map');
        locate.innerHTML = LOCATE_ICON;
        locate.addEventListener('click', () => {
          this.selectPin(pin.id);
          this.map.panTo(pin.lat, pin.lon);
        });
        const remove = element('button', { type: 'button', className: 'icon-button pin-icon pin-delete', title: 'Delete pin' });
        remove.setAttribute('aria-label', 'Delete pin');
        remove.innerHTML = TRASH_ICON;
        remove.addEventListener('click', () => this.guard(() => this.removePin(pin)));
        const info = element('button', { type: 'button', className: 'pin-info' });
        info.setAttribute('aria-label', 'Pin details');
        info.dataset.pinInfo = pin.id;
        info.innerHTML =
          '<svg viewBox="0 0 16 16" width="1em" height="1em" aria-hidden="true"><circle cx="8" cy="8" r="7" fill="none" stroke="currentColor" stroke-width="1.5"/><rect x="7.25" y="7" width="1.5" height="5" rx=".75" fill="currentColor"/><circle cx="8" cy="4.6" r="1" fill="currentColor"/></svg>';
        this.pinTooltip.attach(info, pin.id, () => this.pinTooltipContent(pin, details));
        const lineToggle = element('input', { type: 'checkbox', checked: pin.line });
        lineToggle.addEventListener('change', () => this.guard(() => this.setPinLine(pin, lineToggle.checked)));
        const kind = pin.kind ?? 'map';
        const row = element('div', { className: `pin-row${pin.id === this.selectedPinId ? ' selected' : ''}` }, [
          element('div', { className: 'title' }, [
            element('span', {
              className: `pin-kind ${kind}`,
              textContent: kind === 'place' ? 'place' : 'map',
              title: kind === 'place' ? 'Pinned from a place' : 'Pinned on the map',
            }),
            element('b', { textContent: this.pinName(pin) }),
            info,
          ]),
          element('div', { className: 'pin-actions' }, [
            element('div', { className: 'pin-buttons' }, [
              element('label', { className: 'pin-line-toggle', title: 'Draw this pin\'s sight line for the session eclipse' }, [
                lineToggle,
                'Line',
              ]),
              locate,
              remove,
            ]),
          ]),
        ]);
        return row;
      }),
    );
    if (!views.length) {
      this.ui.pins.append(element('div', { className: 'muted small', textContent: 'No pins yet.' }));
    }
    this.renderSaveState();
  }
}

