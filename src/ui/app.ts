import { describeError } from '../api/http';
import { OverpassUnavailableError } from '../api/overpass';
import { COLOR_VARIABLES, HOURS_PER_DAY, type ColorVariable } from '../config';
import { ensureNeighbors, loadDay, refreshProvinceList } from '../data/loader';
import { ECLIPSES, eclipseById, type Eclipse } from '../eclipses/data';
import { sightLine } from '../eclipses/sightline';
import { downloadDayExport } from '../io/export';
import { importDayFile } from '../io/import';
import { MapView, type PinView, type RenderedPlace } from '../map/map-view';
import { forecasts, pins, provinces, settings, type Settings } from '../store/repository';
import {
  dayStartMs,
  daysBetween,
  formatHour,
  formatUtcTime,
  isInWindow,
  openMeteoWindow,
  todayUtc,
  weekdayUtc,
  HOUR_MS,
} from '../time';
import type { ForecastRecord, Pin, ProvinceRecord } from '../types';
import { byId, element, option } from './dom';
import { renderLegend, renderRanking } from './panels';
import { StatusBar, renderCommit } from './status';

export class App {
  private readonly status = new StatusBar();
  private readonly map: MapView;
  private state: Settings;
  private provinceList: ProvinceRecord[] = [];
  private neighborIds: number[] = [];
  private savedDays = new Map<string, number[]>();
  private records: ForecastRecord[] = [];
  private places: RenderedPlace[] = [];
  private pinList: Pin[] = [];
  private selectedPinId: string | null = null;
  private busy = false;

  private readonly ui = {
    day: byId<HTMLSelectElement>('day'),
    dayPrev: byId<HTMLButtonElement>('day-prev'),
    dayNext: byId<HTMLButtonElement>('day-next'),
    load: byId<HTMLButtonElement>('load'),
    variable: byId<HTMLSelectElement>('variable'),
    eclipse: byId<HTMLSelectElement>('eclipse'),
    showOutlines: byId<HTMLInputElement>('show-outlines'),
    theme: byId<HTMLButtonElement>('theme'),
    hour: byId<HTMLInputElement>('hour'),
    hourPrev: byId<HTMLButtonElement>('hour-prev'),
    hourNext: byId<HTMLButtonElement>('hour-next'),
    clock: byId('clock'),
    eclipseHour: byId<HTMLButtonElement>('eclipse-hour'),
    province: byId<HTMLSelectElement>('province'),
    refreshProvinces: byId<HTMLButtonElement>('refresh-provinces'),
    neighbors: byId('neighbors'),
    exportDay: byId<HTMLButtonElement>('export'),
    importFile: byId<HTMLInputElement>('import'),
    daySummary: byId('day-summary'),
    pinMode: byId<HTMLButtonElement>('pin-mode'),
    pinHint: byId('pin-hint'),
    pins: byId('pins'),
    legend: byId('legend'),
    rankingTitle: byId('ranking-title'),
    ranking: byId('ranking'),
  };

  private constructor(initial: Settings) {
    this.state = initial;
    this.applyTheme();
    this.map = new MapView(byId('map'), this.variable, {
      onMapClick: (lat, lon) => void this.addPin(lat, lon),
      onPinMoved: (pin, lat, lon) => void this.movePin(pin, lat, lon),
      onPinSelected: (pin) => this.selectPin(pin.id),
    });
  }

  static async start(): Promise<App> {
    renderCommit();
    const app = new App(await settings.load());
    app.bindControls();
    await app.initialize();
    return app;
  }

  private get variable(): ColorVariable {
    return COLOR_VARIABLES.find((variable) => variable.key === this.state.variable) ?? COLOR_VARIABLES[0];
  }

  private get eclipse(): Eclipse | undefined {
    return eclipseById(this.state.eclipseId);
  }

  private get day(): string {
    return this.state.day ?? todayUtc();
  }

  private async update(changes: Partial<Settings>): Promise<void> {
    this.state = { ...this.state, ...changes };
    await settings.save(this.state);
  }

  private async initialize(): Promise<void> {
    this.ui.variable.replaceChildren(
      ...COLOR_VARIABLES.map((variable) => option(variable.key, variable.label, variable.key === this.state.variable)),
    );
    this.ui.eclipse.replaceChildren(
      option('', 'None', !this.state.eclipseId),
      ...ECLIPSES.map((eclipse) => option(eclipse.id, eclipse.label, eclipse.id === this.state.eclipseId)),
    );
    this.ui.showOutlines.checked = this.state.showOutlines;
    this.map.setOutlinesVisible(this.state.showOutlines);
    this.ui.hour.value = String(this.state.hour);
    this.pinList = await pins.all();
    await this.refreshDayOptions();
    await this.loadProvinceList(false);
    await this.renderDay();
    this.renderPins();
    this.map.fitToContent();
  }

  private bindControls(): void {
    const ui = this.ui;
    ui.day.addEventListener('change', () => void this.changeDay(ui.day.value));
    ui.dayPrev.addEventListener('click', () => void this.stepDay(-1));
    ui.dayNext.addEventListener('click', () => void this.stepDay(1));
    ui.load.addEventListener('click', () => void this.loadSelected());
    ui.variable.addEventListener('change', () => void this.changeVariable(ui.variable.value));
    ui.eclipse.addEventListener('change', () => void this.changeEclipse(ui.eclipse.value || null));
    ui.showOutlines.addEventListener('change', () => {
      this.map.setOutlinesVisible(ui.showOutlines.checked);
      void this.update({ showOutlines: ui.showOutlines.checked });
    });
    ui.theme.addEventListener('click', () => void this.toggleTheme());
    ui.hour.addEventListener('input', () => void this.changeHour(Number(ui.hour.value)));
    ui.hourPrev.addEventListener('click', () => void this.changeHour(this.state.hour - 1));
    ui.hourNext.addEventListener('click', () => void this.changeHour(this.state.hour + 1));
    ui.eclipseHour.addEventListener('click', () => {
      const hour = this.eclipseHourOnDay();
      if (hour !== null) void this.changeHour(hour);
    });
    ui.province.addEventListener('change', () => void this.changeProvince(Number(ui.province.value) || null));
    ui.refreshProvinces.addEventListener('click', () => void this.loadProvinceList(true));
    ui.exportDay.addEventListener('click', () => void this.exportDay());
    ui.importFile.addEventListener('change', () => void this.importFiles());
    ui.pinMode.addEventListener('click', () => this.togglePinMode());
    matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => {
      if (!this.state.theme) this.refreshTheme();
    });
    addEventListener('keydown', (event) => {
      if (event.target instanceof HTMLInputElement || event.target instanceof HTMLSelectElement) return;
      if (event.key === 'ArrowRight') void this.changeHour(this.state.hour + 1);
      if (event.key === 'ArrowLeft') void this.changeHour(this.state.hour - 1);
      if (event.key === 'Escape' && this.ui.pinMode.classList.contains('on')) this.togglePinMode();
    });
  }

  private resolvedTheme(): 'light' | 'dark' {
    return this.state.theme ?? (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
  }

  private applyTheme(): void {
    document.documentElement.dataset.resolvedTheme = this.resolvedTheme();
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

  private async runExclusive(task: () => Promise<void>): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    this.ui.load.disabled = true;
    try {
      await task();
    } finally {
      this.busy = false;
      this.ui.load.disabled = false;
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
          run: () => void this.loadProvinceList(true),
        });
      }
    }
    this.provinceList.sort((a, b) => a.name.localeCompare(b.name, 'es'));
    this.renderProvinceSelect();
    await this.renderNeighbors();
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
    try {
      this.neighborIds = await ensureNeighbors(province, this.status.progress);
      province.neighborIds = this.neighborIds;
      if (needsNetwork) this.status.show(`Neighbours of ${province.name} saved: ${this.neighborIds.length}.`);
    } catch (error) {
      this.status.show(this.networkErrorMessage(`Could not find the neighbours of ${province.name}`, error), 'error', {
        label: 'Retry',
        run: () => void this.renderNeighbors(),
      });
      this.ui.neighbors.replaceChildren(
        element('span', { className: 'muted small', textContent: 'Neighbours unavailable. Load still works for the province itself.' }),
      );
      return;
    }
    const neighbors = this.neighborIds
      .map((id) => this.provinceById(id))
      .filter((neighbor): neighbor is ProvinceRecord => Boolean(neighbor))
      .sort((a, b) => a.name.localeCompare(b.name, 'es'));
    this.ui.neighbors.replaceChildren(
      ...neighbors.map((neighbor) => {
        const checkbox = element('input', {
          type: 'checkbox',
          checked: this.state.neighborIds.includes(neighbor.osmId),
        });
        checkbox.addEventListener('change', () => void this.toggleNeighbor(neighbor.osmId, checkbox.checked));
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
    await this.renderNeighbors();
    await this.renderDay();
  }

  private async toggleNeighbor(osmId: number, checked: boolean): Promise<void> {
    const neighborIds = checked
      ? [...new Set([...this.state.neighborIds, osmId])]
      : this.state.neighborIds.filter((id) => id !== osmId);
    await this.update({ neighborIds });
    this.renderDaySummary();
  }

  private async refreshDayOptions(): Promise<void> {
    this.savedDays = await forecasts.savedProvinceIdsByDay();
    const window = openMeteoWindow();
    const savedDays = [...this.savedDays.keys()].sort();
    const availableDays = daysBetween(window.first, window.last).filter((day) => !this.savedDays.has(day));
    const today = todayUtc();
    const describe = (day: string) => `${day} ${weekdayUtc(day)}${day === today ? ' · today' : ''}`;
    const savedGroup = element('optgroup', { label: 'Saved in this browser' }, [
      ...savedDays.map((day) => {
        const count = this.savedDays.get(day)!.length;
        const outside = isInWindow(day, window) ? '' : ' · offline only';
        return option(day, `● ${describe(day)} · ${count} saved${outside}`, day === this.day);
      }),
    ]);
    const availableGroup = element('optgroup', { label: 'Available from Open-Meteo' }, [
      ...availableDays.map((day) => option(day, `○ ${describe(day)}`, day === this.day)),
    ]);
    this.ui.day.replaceChildren(...(savedDays.length ? [savedGroup] : []), availableGroup);
    if (!this.allowedDays().includes(this.day)) {
      const fallback = isInWindow(today, window) ? today : (savedDays.at(-1) ?? window.last);
      await this.update({ day: fallback });
    }
    this.ui.day.value = this.day;
  }

  private allowedDays(): string[] {
    const window = openMeteoWindow();
    return [...new Set([...daysBetween(window.first, window.last), ...this.savedDays.keys()])].sort();
  }

  private async changeDay(day: string): Promise<void> {
    await this.update({ day });
    this.ui.day.value = day;
    await this.renderDay();
  }

  private async stepDay(direction: -1 | 1): Promise<void> {
    const days = this.allowedDays();
    const index = days.indexOf(this.day);
    const next = days[index + direction];
    if (next) await this.changeDay(next);
  }

  private async changeVariable(key: string): Promise<void> {
    await this.update({ variable: key });
    this.map.setVariable(this.variable);
    this.renderPanels();
  }

  private async changeHour(hour: number): Promise<void> {
    const clamped = Math.min(HOURS_PER_DAY - 1, Math.max(0, hour));
    await this.update({ hour: clamped });
    this.ui.hour.value = String(clamped);
    this.map.setHour(clamped);
    this.renderClock();
    this.renderPanels();
  }

  private async changeEclipse(eclipseId: string | null): Promise<void> {
    await this.update({ eclipseId });
    this.renderPins();
    this.renderClock();
  }

  private async renderDay(): Promise<void> {
    this.records = await forecasts.forDay(this.day);
    const provinceRecords = new Map((await provinces.all()).map((record) => [record.osmId, record]));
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
    this.renderDaySummary();
  }

  private renderDaySummary(): void {
    const savedIds = new Set(this.records.map((record) => record.provinceId));
    const selected = this.selectedProvinces();
    const missing = selected.filter((province) => !savedIds.has(province.osmId));
    const parts: string[] = [];
    if (this.records.length) {
      const sources = [...new Set(this.records.map((record) => `${record.source.provider} (${record.source.model})`))];
      parts.push(
        `${this.day}: ${this.records.map((record) => record.provinceName).join(', ')} · ${this.places.length} places · ${sources.join(', ')}`,
      );
    } else {
      parts.push(`${this.day}: nothing saved yet.`);
    }
    if (missing.length) {
      const canDownload = isInWindow(this.day, openMeteoWindow());
      parts.push(
        canDownload
          ? `Load will download: ${missing.map((province) => province.name).join(', ')}.`
          : `Not available for ${missing.map((province) => province.name).join(', ')}: outside the Open-Meteo window.`,
      );
    } else if (!selected.length) {
      parts.push('Choose a province to download data.');
    }
    this.ui.daySummary.textContent = parts.join(' ');
    this.ui.exportDay.disabled = this.records.length === 0;
  }

  private renderClock(): void {
    const hourStart = dayStartMs(this.day) + this.state.hour * HOUR_MS;
    const kind = hourStart < Date.now() ? 'model analysis (past)' : 'forecast';
    this.ui.clock.textContent = `${this.day} ${formatHour(this.state.hour)} · ${kind}`;
    this.ui.hourPrev.disabled = this.state.hour === 0;
    this.ui.hourNext.disabled = this.state.hour === HOURS_PER_DAY - 1;
    const eclipseHour = this.eclipseHourOnDay();
    this.ui.eclipseHour.hidden = eclipseHour === null;
    if (eclipseHour !== null) this.ui.eclipseHour.textContent = `Eclipse hour (${formatHour(eclipseHour)})`;
  }

  private eclipseHourOnDay(): number | null {
    const eclipse = this.eclipse;
    if (!eclipse) return null;
    const pin = this.pinList.find((candidate) => candidate.id === this.selectedPinId) ?? this.pinList[0];
    if (!pin) return null;
    const { maximum } = sightLine(eclipse, pin.lat, pin.lon);
    const nearestHourMs = Math.round(maximum.utcMs / HOUR_MS) * HOUR_MS;
    const hour = (nearestHourMs - dayStartMs(this.day)) / HOUR_MS;
    return hour >= 0 && hour < HOURS_PER_DAY ? hour : null;
  }

  private renderPanels(): void {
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
      const day = this.day;
      this.status.show(`Loading ${day}…`);
      const result = await loadDay(day, selected, this.status.progress);
      await this.refreshDayOptions();
      if (day === this.day) await this.renderDay();
      this.map.fitToContent();
      const messages: string[] = [];
      if (result.fromNetwork.length) messages.push(`Downloaded and saved: ${result.fromNetwork.join(', ')}.`);
      const fromStore = result.records.length - result.fromNetwork.length;
      if (fromStore > 0) messages.push(`${fromStore} province(s) already saved, no network used.`);
      messages.push(...result.warnings);
      result.failures.forEach((failure) => messages.push(`${failure.provinceName} failed: ${failure.message}`));
      const level = result.failures.length ? 'error' : result.warnings.length ? 'warning' : 'info';
      const retry = result.failures.length ? { label: 'Retry', run: () => void this.loadSelected() } : null;
      this.status.show(messages.join(' '), level, retry);
    });
  }

  private async exportDay(): Promise<void> {
    try {
      await downloadDayExport(this.day);
      this.status.show(`Exported ${this.day}.`);
    } catch (error) {
      this.status.show(`Export failed: ${describeError(error)}`, 'error');
    }
  }

  private async importFiles(): Promise<void> {
    const files = [...(this.ui.importFile.files ?? [])];
    this.ui.importFile.value = '';
    const messages: string[] = [];
    let lastDay: string | null = null;
    let failed = false;
    for (const file of files) {
      try {
        const summary = await importDayFile(file);
        lastDay = summary.day;
        messages.push(
          `Imported ${summary.day}: ${summary.provinceNames.join(', ')} (${summary.placeCount} places).`,
        );
      } catch (error) {
        failed = true;
        messages.push(`${file.name}: ${describeError(error)}`);
      }
    }
    this.provinceList = await provinces.all();
    this.provinceList.sort((a, b) => a.name.localeCompare(b.name, 'es'));
    this.renderProvinceSelect();
    await this.refreshDayOptions();
    if (lastDay) await this.changeDay(lastDay);
    this.map.fitToContent();
    this.status.show(messages.join(' '), failed ? 'error' : 'info');
  }

  private togglePinMode(): void {
    const enabled = !this.ui.pinMode.classList.contains('on');
    this.ui.pinMode.classList.toggle('on', enabled);
    this.ui.pinMode.textContent = enabled ? 'Done' : 'Add pins';
    this.ui.pinHint.textContent = enabled ? 'Click the map to drop a pin' : '';
    this.map.setPinMode(enabled);
  }

  private async addPin(lat: number, lon: number): Promise<void> {
    const pin: Pin = {
      id: crypto.randomUUID(),
      lat: Math.round(lat * 1e5) / 1e5,
      lon: Math.round(lon * 1e5) / 1e5,
      createdAt: new Date().toISOString(),
    };
    await pins.save(pin);
    this.pinList.push(pin);
    this.selectedPinId = pin.id;
    this.renderPins();
    this.renderClock();
  }

  private async movePin(pin: Pin, lat: number, lon: number): Promise<void> {
    const moved = { ...pin, lat: Math.round(lat * 1e5) / 1e5, lon: Math.round(lon * 1e5) / 1e5 };
    await pins.save(moved);
    this.pinList = this.pinList.map((candidate) => (candidate.id === pin.id ? moved : candidate));
    this.selectedPinId = pin.id;
    this.renderPins();
    this.renderClock();
  }

  private async removePin(pin: Pin): Promise<void> {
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

  private pinViews(): PinView[] {
    const eclipse = this.eclipse;
    return this.pinList.map((pin, index) => {
      const name = `Pin ${index + 1}`;
      if (!eclipse) return { pin, line: null, label: name };
      const line = sightLine(eclipse, pin.lat, pin.lon);
      const { maximum } = line;
      if (!maximum.visible) return { pin, line, label: `${name} · eclipse not visible` };
      return {
        pin,
        line,
        label: `${name} · ${formatUtcTime(maximum.utcMs)} · az ${maximum.sunAzimuthDeg.toFixed(1)}° · alt ${maximum.sunAltitudeDeg.toFixed(1)}°`,
      };
    });
  }

  private renderPins(): void {
    const views = this.pinViews();
    this.map.setPins(views);
    this.ui.pins.replaceChildren(
      ...views.map(({ pin, line }, index) => {
        const locate = element('button', { textContent: 'Locate', title: 'Centre the map on this pin' });
        locate.addEventListener('click', () => {
          this.selectPin(pin.id);
          this.map.panTo(pin.lat, pin.lon);
        });
        const remove = element('button', { textContent: 'Delete', title: 'Delete this pin' });
        remove.addEventListener('click', () => void this.removePin(pin));
        const facts = element('div', { className: 'facts' }, [`${pin.lat.toFixed(5)}, ${pin.lon.toFixed(5)}`]);
        if (this.eclipse && line) {
          const { maximum } = line;
          const kind = maximum.insideCentralPath
            ? this.eclipse.type === 'total'
              ? 'total'
              : 'annular'
            : 'partial';
          facts.append(
            element('br'),
            maximum.visible
              ? `Max ${formatUtcTime(maximum.utcMs)} · Sun az ${maximum.sunAzimuthDeg.toFixed(1)}° · alt ${maximum.sunAltitudeDeg.toFixed(1)}° · ${kind}, magnitude ${maximum.magnitude.toFixed(3)} · line ±${line.halfLengthKm} km`
              : `Eclipse not visible here (Sun alt ${maximum.sunAltitudeDeg.toFixed(1)}°, magnitude ${maximum.magnitude.toFixed(3)})`,
          );
        } else if (!this.eclipse) {
          facts.append(element('br'), 'Choose an eclipse to draw the sight line');
        }
        return element('div', { className: `pin-row${pin.id === this.selectedPinId ? ' selected' : ''}` }, [
          element('div', { className: 'title' }, [element('b', { textContent: `Pin ${index + 1}` }), locate, remove]),
          facts,
        ]);
      }),
    );
    if (!views.length) {
      this.ui.pins.append(element('div', { className: 'muted small', textContent: 'No pins yet.' }));
    }
  }
}

