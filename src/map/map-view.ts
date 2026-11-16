import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import type { Geometry } from 'geojson';
import { BASEMAP, DEFAULT_VIEW, HOURS_PER_DAY, PLACE_KINDS, type ColorVariable } from '../config';
import type { SightLine } from '../eclipses/sightline';
import type { ForecastPlace, Pin } from '../types';
import { colorFor, cssVar } from './colors';
import { escapeHtml, placePopupHtml, placeTooltipHtml } from './popups';

export interface RenderedPlace extends ForecastPlace {
  provinceName: string;
}

export interface OutlineShape {
  name: string;
  outline: Geometry;
}

export interface ProvinceShape {
  id: number;
  name: string;
  outline: Geometry;
}

interface IndexedProvince {
  shape: ProvinceShape;
  bounds: L.LatLngBounds;
  polygons: number[][][][];
}

export interface PinView {
  pin: Pin;
  line: SightLine | null;
  label: string;
  details: string[];
}

export interface MapCallbacks {
  onAddPin(lat: number, lon: number, place?: { name: string; osmNodeId: number | null }): void;
  onRemovePin(pin: Pin): void;
  onPinMoved(pin: Pin, lat: number, lon: number): void;
  onPinSelected(pin: Pin): void;
  onProvinceToggled(id: number): void;
  onProvinceHovered(): void;
  onReloadProvince(id: number): void;
  isBusy(): boolean;
}

const COORDINATE_DECIMALS = 5;
const RELOAD_ICON =
  '<svg viewBox="0 0 16 16" width="13" height="13" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M13.5 8a5.5 5.5 0 1 1-1.6-3.9"/><path d="M12.5 1.8v2.6H9.9"/></svg>';
const PLACE_PIN_EXTRA_RADIUS = 4;
const PLACE_PIN_STROKE = 3;

function polygonsOf(geometry: Geometry): number[][][][] {
  if (geometry.type === 'Polygon') return [geometry.coordinates];
  if (geometry.type === 'MultiPolygon') return geometry.coordinates;
  return [];
}

function insideRing(lon: number, lat: number, ring: number[][]): boolean {
  let inside = false;
  for (let index = 0, previous = ring.length - 1; index < ring.length; previous = index++) {
    const [xi, yi] = ring[index];
    const [xj, yj] = ring[previous];
    if (yi > lat !== yj > lat && lon < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

const hoverCapable = () => matchMedia('(hover: hover) and (pointer: fine)').matches;

export const roundCoordinate = (value: number) => Number(value.toFixed(COORDINATE_DECIMALS));

function popupButton(label: string, onClick: () => void): HTMLButtonElement {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'popup-action';
  button.textContent = label;
  button.addEventListener('click', onClick);
  return button;
}

const byDrawOrder = (a: RenderedPlace, b: RenderedPlace) => PLACE_KINDS[a.kind].drawOrder - PLACE_KINDS[b.kind].drawOrder;

export class MapView {
  private readonly map: L.Map;
  private readonly outlineRenderer: L.Canvas;
  private readonly dataRenderer: L.Canvas;
  private readonly overviewRenderer: L.Canvas;
  private readonly overviewLayer = L.layerGroup();
  private readonly hoverLayer = L.layerGroup();
  private readonly hoverTooltip = L.tooltip({ direction: 'top', offset: [0, -14], className: 'province-tooltip', opacity: 1 });
  private provinceShapes: IndexedProvince[] = [];
  private selectedProvinceIds = new Set<number>();
  private hoveredProvinceId: number | null = null;
  private readonly outlineLayer = L.layerGroup();
  private readonly placeLayer = L.layerGroup();
  private readonly sightLineLayer = L.layerGroup();
  private readonly pinLayer = L.layerGroup();
  private readonly placePinLayer = L.layerGroup();
  private placePinMarkers: { marker: L.CircleMarker; place: RenderedPlace | undefined }[] = [];
  private tiles: L.TileLayer | null = null;
  private places: RenderedPlace[] = [];
  private pinPlaces: RenderedPlace[] = [];
  private markers: L.CircleMarker[] = [];
  private placeStyles: L.PathOptions[][] = [];
  private appliedStyles: (L.PathOptions | undefined)[] = [];
  private outlines: OutlineShape[] = [];
  private pinViews: PinView[] = [];
  private variable: ColorVariable;
  private hour = 0;
  private popupWasOpen = false;

  constructor(container: HTMLElement, variable: ColorVariable, private readonly callbacks: MapCallbacks) {
    this.variable = variable;
    this.map = L.map(container, { preferCanvas: true, zoomControl: true, tapHold: true }).setView(
      DEFAULT_VIEW.center,
      DEFAULT_VIEW.zoom,
    );
    this.overviewRenderer = this.canvasPane('overview', 405, false);
    this.outlineRenderer = this.canvasPane('outlines', 410, false);
    this.overviewLayer.addTo(this.map);
    this.hoverLayer.addTo(this.map);
    this.dataRenderer = this.canvasPane('data', 420, true);
    this.map.createPane('pins').style.zIndex = '640';
    this.outlineLayer.addTo(this.map);
    this.placeLayer.addTo(this.map);
    this.sightLineLayer.addTo(this.map);
    this.pinLayer.addTo(this.map);
    this.placePinLayer.addTo(this.map);
    this.map.on('preclick', () => (this.popupWasOpen = this.map.hasLayer(this.openPopup)));
    this.map.on('click', (event: L.LeafletMouseEvent) => {
      if (this.popupWasOpen) {
        this.popupWasOpen = false;
        return;
      }
      const province = this.provinceAt(event.latlng);
      if (!province) return;
      this.clearHover();
      this.callbacks.onProvinceToggled(province.shape.id);
    });
    this.map.on('contextmenu', (event: L.LeafletMouseEvent) => {
      event.originalEvent?.preventDefault();
      this.clearHover();
      this.openAddPinPopup(event.latlng);
    });
    this.map.on('mousemove', (event: L.LeafletMouseEvent) => {
      if (hoverCapable()) this.hoverAt(event.latlng);
    });
    this.map.on('mouseout', () => this.clearHover());
    addEventListener('keydown', (event) => {
      if (event.key === 'Escape') this.map.closePopup();
    });
    this.refreshBasemap();
  }

  private canvasPane(name: string, zIndex: number, interactive: boolean): L.Canvas {
    const pane = this.map.createPane(name);
    pane.style.zIndex = String(zIndex);
    if (!interactive) pane.style.pointerEvents = 'none';
    return L.canvas({ pane: name });
  }

  refreshBasemap(): void {
    if (this.tiles) this.map.removeLayer(this.tiles);
    const dark = document.documentElement.dataset.resolvedTheme === 'dark';
    const layer = dark ? BASEMAP.darkLayer : BASEMAP.lightLayer;
    this.tiles = L.tileLayer(BASEMAP.urlTemplate.replace('{layer}', layer), {
      maxZoom: BASEMAP.maxZoom,
      maxNativeZoom: BASEMAP.maxNativeZoom,
      attribution: BASEMAP.attribution,
    }).addTo(this.map);
    this.tiles.bringToBack();
  }

  refreshTheme(): void {
    this.refreshBasemap();
    this.drawOverview();
    this.drawOutlines();
    this.computePlaceStyles();
    this.restylePlaces();
    this.drawOverlays();
  }

  private drawOverlays(): void {
    this.drawSightLines();
    this.drawPlacePins();
  }

  placeForPin(pin: Pin): RenderedPlace | undefined {
    const byNode =
      pin.osmNodeId !== undefined && pin.osmNodeId !== null
        ? this.pinPlaces.find((place) => place.osmNodeId === pin.osmNodeId)
        : undefined;
    return (
      byNode ??
      this.pinPlaces.find((place) => roundCoordinate(place.lat) === pin.lat && roundCoordinate(place.lon) === pin.lon)
    );
  }

  private pinForPlace(place: RenderedPlace): Pin | undefined {
    return this.pinViews.find(({ pin }) => pin.kind === 'place' && this.placeForPin(pin) === place)?.pin ??
      this.pinViews.find(({ pin }) => pin.lat === roundCoordinate(place.lat) && pin.lon === roundCoordinate(place.lon))?.pin;
  }

  private openPopup: L.Popup = L.popup();

  private openAddPinPopup(latlng: L.LatLng): void {
    const lat = roundCoordinate(latlng.lat);
    const lon = roundCoordinate(latlng.lng);
    const button = popupButton('Add pin', () => this.callbacks.onAddPin(lat, lon));
    const actions = document.createElement('div');
    actions.className = 'popup-actions';
    actions.append(button);
    const province = this.provinceAt(latlng)?.shape;
    if (province && this.selectedProvinceIds.has(province.id)) {
      const reload = popupButton(`Reload ${province.name}`, () => {
        this.map.closePopup();
        this.callbacks.onReloadProvince(province.id);
      });
      reload.insertAdjacentHTML('afterbegin', RELOAD_ICON);
      if (this.callbacks.isBusy()) {
        reload.disabled = true;
        reload.title = 'Wait for the current load to finish, or cancel it.';
      } else {
        reload.title = `Download the forecasts of ${province.name} again for the session's range and replace the stored days`;
      }
      actions.append(reload);
    }
    const content = document.createElement('div');
    content.className = 'add-pin-popup';
    content.append(`${lat.toFixed(COORDINATE_DECIMALS)}, ${lon.toFixed(COORDINATE_DECIMALS)}`, actions);
    this.showPopup(latlng, content);
  }

  private openPlacePopup(place: RenderedPlace): void {
    const content = document.createElement('div');
    content.innerHTML = placePopupHtml(place, this.hour);
    const existing = this.pinForPlace(place);
    const view = existing && this.pinViews.find((candidate) => candidate.pin.id === existing.id);
    if (view) {
      const details = document.createElement('div');
      details.className = 'pin-details popup-pin-details';
      details.append(...view.details.flatMap((line, index) => (index ? [document.createElement('br'), line] : [line])));
      content.append(details);
    }
    content.append(
      existing
        ? popupButton('Remove pin', () => this.callbacks.onRemovePin(existing))
        : popupButton('Pin here', () =>
            this.callbacks.onAddPin(roundCoordinate(place.lat), roundCoordinate(place.lon), {
              name: place.name,
              osmNodeId: place.osmNodeId,
            }),
          ),
    );
    this.showPopup(L.latLng(place.lat, place.lon), content);
  }

  private showPopup(latlng: L.LatLng, content: HTMLElement): void {
    this.openPopup = L.popup({ offset: [0, -4] }).setLatLng(latlng).setContent(content);
    this.openPopup.openOn(this.map);
  }

  closePopup(): void {
    this.map.closePopup();
  }

  setOverviewVisible(visible: boolean): void {
    if (visible) this.overviewLayer.addTo(this.map);
    else this.map.removeLayer(this.overviewLayer);
  }

  setProvinceShapes(shapes: ProvinceShape[]): void {
    this.provinceShapes = shapes.map((shape) => ({
      shape,
      bounds: L.geoJSON(shape.outline).getBounds(),
      polygons: polygonsOf(shape.outline),
    }));
    this.drawOverview();
  }

  setSelectedProvinces(ids: Set<number>): void {
    this.selectedProvinceIds = ids;
    this.clearHover();
  }

  private overviewOptions() {
    return { renderer: this.overviewRenderer, interactive: false };
  }

  private drawOverview(): void {
    this.overviewLayer.clearLayers();
    this.provinceShapes.forEach(({ shape }) =>
      L.geoJSON(shape.outline, {
        ...this.overviewOptions(),
        style: { color: cssVar('--ink-2'), weight: 1, opacity: 0.35, fill: true, fillColor: cssVar('--ink'), fillOpacity: 0.02 },
      }).addTo(this.overviewLayer),
    );
  }

  private provinceAt(latlng: L.LatLng): IndexedProvince | undefined {
    return this.provinceShapes.find(
      ({ bounds, polygons }) =>
        bounds.contains(latlng) &&
        polygons.some(
          (polygon) =>
            insideRing(latlng.lng, latlng.lat, polygon[0]) &&
            !polygon.slice(1).some((hole) => insideRing(latlng.lng, latlng.lat, hole)),
        ),
    );
  }

  private hoverAt(latlng: L.LatLng): void {
    const province = this.provinceAt(latlng);
    if (!province) {
      this.clearHover();
      return;
    }
    if (province.shape.id !== this.hoveredProvinceId) {
      this.hoveredProvinceId = province.shape.id;
      this.hoverLayer.clearLayers();
      L.geoJSON(province.shape.outline, {
        ...this.overviewOptions(),
        style: { color: cssVar('--accent'), weight: 2, opacity: 0.9, fill: true, fillColor: cssVar('--accent'), fillOpacity: 0.08 },
      }).addTo(this.hoverLayer);
      const selected = this.selectedProvinceIds.has(province.shape.id);
      this.hoverTooltip.setContent(
        `${escapeHtml(province.shape.name)} <span class="muted">· click to ${selected ? 'remove' : 'select'}</span>`,
      );
      this.map.getContainer().classList.add('province-pickable');
      this.callbacks.onProvinceHovered();
    }
    this.hoverTooltip.setLatLng(latlng);
    if (!this.map.hasLayer(this.hoverTooltip)) this.hoverTooltip.addTo(this.map);
  }

  private clearHover(): void {
    if (this.hoveredProvinceId === null) return;
    this.hoveredProvinceId = null;
    this.hoverLayer.clearLayers();
    this.hoverTooltip.remove();
    this.map.getContainer().classList.remove('province-pickable');
  }

  setOutlines(outlines: OutlineShape[]): void {
    this.outlines = outlines;
    this.drawOutlines();
  }

  private drawOutlines(): void {
    this.outlineLayer.clearLayers();
    const shared = { renderer: this.outlineRenderer, interactive: false };
    this.outlines.forEach(({ outline }) =>
      L.geoJSON(outline, {
        ...shared,
        style: {
          color: cssVar('--surface'),
          weight: 9,
          opacity: 0.85,
          fill: true,
          fillColor: cssVar('--ink'),
          fillOpacity: 0.05,
        },
      }).addTo(this.outlineLayer),
    );
    this.outlines.forEach(({ outline }) =>
      L.geoJSON(outline, { ...shared, style: { color: cssVar('--ink-2'), weight: 3, opacity: 1, fill: false } }).addTo(
        this.outlineLayer,
      ),
    );
    this.outlines.forEach(({ name, outline }) => {
      const center = L.geoJSON(outline).getBounds().getCenter();
      L.marker(center, {
        interactive: false,
        icon: L.divIcon({
          className: 'province-label',
          html: `<span>${escapeHtml(name)}</span>`,
          iconSize: [160, 18],
          iconAnchor: [80, 9],
        }),
      }).addTo(this.outlineLayer);
    });
  }

  setPlaces(places: RenderedPlace[], hour = this.hour, pinPlaces = places): void {
    this.pinPlaces = pinPlaces;
    this.hour = hour;
    const incoming = new Map(places.map((place) => [place.id, place]));
    const keepsMarkers =
      this.places.length > 0 &&
      incoming.size >= this.places.length &&
      this.places.every((place) => incoming.get(place.id)?.kind === place.kind);
    let added = 0;
    if (keepsMarkers) {
      const known = new Set(this.places.map((place) => place.id));
      const extra = [...incoming.values()].filter((place) => !known.has(place.id)).sort(byDrawOrder);
      const first = this.places.length;
      this.places = [...this.places.map((place) => incoming.get(place.id)!), ...extra];
      added = extra.length;
      if (added) this.addPlaceMarkers(first);
    } else {
      this.places = [...incoming.values()].sort(byDrawOrder);
      this.placeLayer.clearLayers();
      this.appliedStyles = [];
      this.markers = [];
      this.addPlaceMarkers(0);
    }
    this.computePlaceStyles();
    this.restylePlaces();
    if (keepsMarkers && !added) this.drawPlacePins();
    else this.drawOverlays();
  }

  private addPlaceMarkers(first: number): void {
    for (let index = first; index < this.places.length; index++) {
      const place = this.places[index];
      const marker = L.circleMarker([place.lat, place.lon], {
        renderer: this.dataRenderer,
        radius: PLACE_KINDS[place.kind].radius,
        weight: 1.5,
        fillOpacity: 0.95,
        bubblingMouseEvents: false,
      });
      marker.on('mouseover', () =>
        marker
          .bindTooltip(placeTooltipHtml(this.places[index], this.variable, this.hour), { direction: 'top', offset: [0, -4] })
          .openTooltip(),
      );
      marker.on('click', () => this.openPlacePopup(this.places[index]));
      marker.addTo(this.placeLayer);
      this.markers.push(marker);
    }
  }

  private computePlaceStyles(): void {
    const ring = cssVar('--ring');
    const shared = new Map<string, L.PathOptions>();
    const styleFor = (value: number | null): L.PathOptions => {
      const fillColor = colorFor(value, this.variable);
      const hasValue = value !== null;
      const key = `${fillColor}|${hasValue}`;
      let style = shared.get(key);
      if (!style) {
        style = { fillColor, color: ring, fillOpacity: hasValue ? 0.95 : 0.3, dashArray: hasValue ? undefined : '2,2' };
        shared.set(key, style);
      }
      return style;
    };
    const colors = new Map<number | null, L.PathOptions>();
    const cached = (value: number | null) => {
      let style = colors.get(value);
      if (!style) {
        style = styleFor(value);
        colors.set(value, style);
      }
      return style;
    };
    this.placeStyles = this.places.map((place) => {
      const series = place.series[this.variable.key];
      return Array.from({ length: HOURS_PER_DAY }, (_, hour) => cached(series?.[hour] ?? null));
    });
    this.appliedStyles = [];
  }

  setVariable(variable: ColorVariable): void {
    this.variable = variable;
    this.computePlaceStyles();
    this.restylePlaces();
  }

  setHour(hour: number): void {
    this.hour = hour;
    this.restylePlaces();
  }

  private restylePlaces(): void {
    this.markers.forEach((marker, index) => {
      const style = this.placeStyles[index]?.[this.hour];
      if (!style || this.appliedStyles[index] === style) return;
      marker.setStyle(style);
      this.appliedStyles[index] = style;
    });
    this.restylePlacePins();
  }

  private placePinStyle(place: RenderedPlace | undefined): L.CircleMarkerOptions {
    const value = place?.series[this.variable.key]?.[this.hour] ?? null;
    const hasValue = value !== null;
    return {
      fillColor: colorFor(value, this.variable),
      color: cssVar('--mark'),
      weight: PLACE_PIN_STROKE,
      fillOpacity: hasValue ? 0.95 : 0.3,
      dashArray: hasValue ? undefined : '2,2',
    };
  }

  private restylePlacePins(): void {
    this.placePinMarkers.forEach(({ marker, place }) => marker.setStyle(this.placePinStyle(place)));
  }

  private drawPlacePins(): void {
    this.placePinLayer.clearLayers();
    this.placePinMarkers = this.pinViews
      .filter(({ pin }) => pin.kind === 'place')
      .map((view) => {
        const { pin, label } = view;
        const place = this.placeForPin(pin);
        const kind = place?.kind ?? 'village';
        const marker = L.circleMarker([pin.lat, pin.lon], {
          renderer: this.dataRenderer,
          radius: PLACE_KINDS[kind].radius + PLACE_PIN_EXTRA_RADIUS,
          bubblingMouseEvents: false,
          ...this.placePinStyle(place),
        });
        marker.bindTooltip(escapeHtml(label), {
          permanent: true,
          direction: 'right',
          offset: [PLACE_KINDS[kind].radius + PLACE_PIN_EXTRA_RADIUS, 0],
          className: 'pin-label',
        });
        marker.on('click', () => {
          this.callbacks.onPinSelected(pin);
          if (place) this.openPlacePopup(place);
          else this.showPinDetails(view, L.latLng(pin.lat, pin.lon), true);
        });
        marker.addTo(this.placePinLayer);
        return { marker, place };
      });
  }

  focusPlace(place: RenderedPlace): void {
    this.map.setView([place.lat, place.lon], Math.max(this.map.getZoom(), 10));
    this.openPlacePopup(place);
  }

  fitToContent(): void {
    const bounds = L.latLngBounds([]);
    this.places.forEach((place) => bounds.extend([place.lat, place.lon]));
    this.outlines.forEach(({ outline }) => bounds.extend(L.geoJSON(outline).getBounds()));
    if (bounds.isValid()) this.map.fitBounds(bounds, { padding: [24, 24] });
  }

  setPins(pinViews: PinView[]): void {
    this.pinViews = pinViews;
    this.pinLayer.clearLayers();
    pinViews.forEach((view) => {
      const { pin, label } = view;
      if (pin.kind === 'place') return;
      const marker = L.marker([pin.lat, pin.lon], {
        pane: 'pins',
        draggable: true,
        icon: L.divIcon({ className: 'pin-icon', html: '<span></span>', iconSize: [17, 17], iconAnchor: [8.5, 8.5] }),
      });
      marker.bindTooltip(escapeHtml(label), {
        permanent: true,
        direction: 'right',
        offset: [8, 0],
        className: 'pin-label',
      });
      marker.on('click', () => {
        this.callbacks.onPinSelected(pin);
        this.showPinDetails(view, L.latLng(pin.lat, pin.lon));
      });
      marker.on('dragend', () => {
        const position = marker.getLatLng();
        this.callbacks.onPinMoved(pin, position.lat, position.lng);
      });
      marker.addTo(this.pinLayer);
    });
    this.drawOverlays();
  }

  private showPinDetails(view: PinView, latlng: L.LatLng, withRemove = false): void {
    const content = document.createElement('div');
    content.className = 'pin-details';
    const title = document.createElement('b');
    title.textContent = view.label;
    content.append(title);
    view.details.forEach((line) => {
      content.append(document.createElement('br'), line);
    });
    if (withRemove) content.append(document.createElement('br'), popupButton('Remove pin', () => this.callbacks.onRemovePin(view.pin)));
    this.showPopup(latlng, content);
  }

  private drawSightLines(): void {
    this.sightLineLayer.clearLayers();
    const accent = cssVar('--mark');
    const halo = cssVar('--surface');
    const renderer = this.dataRenderer;
    this.pinViews.forEach((view) => {
      const { line } = view;
      if (!line?.maximum.visible) return;
      const openDetails = (event: L.LeafletMouseEvent) => this.showPinDetails(view, event.latlng);
      L.polyline(line.awayFromSun, { renderer, color: halo, weight: 5, opacity: 0.6, interactive: false }).addTo(
        this.sightLineLayer,
      );
      L.polyline(line.awayFromSun, {
        renderer,
        color: accent,
        weight: 2,
        opacity: 0.5,
        dashArray: '4,5',
        bubblingMouseEvents: false,
      })
        .on('click', openDetails)
        .addTo(this.sightLineLayer);
      L.polyline(line.towardsSun, { renderer, color: halo, weight: 7, opacity: 0.8, interactive: false }).addTo(
        this.sightLineLayer,
      );
      L.polyline(line.towardsSun, {
        renderer,
        color: accent,
        weight: 3,
        opacity: 1,
        dashArray: '10,6',
        bubblingMouseEvents: false,
      })
        .on('click', openDetails)
        .addTo(this.sightLineLayer);
      const drawTicks = (ticks: SightLine['ticksTowardsSun'], faded: boolean) =>
        ticks.forEach((tick) => {
          L.circleMarker(tick.point, {
            renderer,
            radius: 2.5,
            weight: 0,
            fillColor: accent,
            fillOpacity: faded ? 0.5 : 1,
            interactive: false,
          }).addTo(this.sightLineLayer);
          L.marker(tick.point, {
            interactive: false,
            icon: L.divIcon({
              className: faded ? 'km-label faded' : 'km-label',
              html: `<span>${tick.km}</span>`,
              iconSize: [34, 14],
              iconAnchor: [-4, 16],
            }),
          }).addTo(this.sightLineLayer);
        });
      drawTicks(line.ticksTowardsSun, false);
      drawTicks(line.ticksAwayFromSun, true);
    });
  }

  panTo(lat: number, lon: number): void {
    this.map.panTo([lat, lon]);
  }

  invalidateSize(): void {
    this.map.invalidateSize();
  }
}
