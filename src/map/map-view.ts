import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import type { Geometry } from 'geojson';
import { BASEMAP, DEFAULT_VIEW, PLACE_KINDS, type ColorVariable } from '../config';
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

export interface PinView {
  pin: Pin;
  line: SightLine | null;
  label: string;
}

export interface MapCallbacks {
  onMapClick(lat: number, lon: number): void;
  onPinMoved(pin: Pin, lat: number, lon: number): void;
  onPinSelected(pin: Pin): void;
}

export class MapView {
  private readonly map: L.Map;
  private readonly outlineRenderer: L.Canvas;
  private readonly dataRenderer: L.Canvas;
  private readonly outlineLayer = L.layerGroup();
  private readonly placeLayer = L.layerGroup();
  private readonly sightLineLayer = L.layerGroup();
  private readonly pinLayer = L.layerGroup();
  private tiles: L.TileLayer | null = null;
  private places: RenderedPlace[] = [];
  private markers: L.CircleMarker[] = [];
  private outlines: OutlineShape[] = [];
  private pinViews: PinView[] = [];
  private variable: ColorVariable;
  private hour = 0;
  private pinMode = false;

  constructor(container: HTMLElement, variable: ColorVariable, private readonly callbacks: MapCallbacks) {
    this.variable = variable;
    this.map = L.map(container, { preferCanvas: true, zoomControl: true }).setView(
      DEFAULT_VIEW.center,
      DEFAULT_VIEW.zoom,
    );
    this.outlineRenderer = this.canvasPane('outlines', 410, false);
    this.dataRenderer = this.canvasPane('data', 420, true);
    this.map.createPane('pins').style.zIndex = '640';
    this.outlineLayer.addTo(this.map);
    this.placeLayer.addTo(this.map);
    this.sightLineLayer.addTo(this.map);
    this.pinLayer.addTo(this.map);
    this.map.on('click', (event: L.LeafletMouseEvent) => {
      if (this.pinMode) this.callbacks.onMapClick(event.latlng.lat, event.latlng.lng);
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
      attribution: `${BASEMAP.attribution} · forecast: Open-Meteo`,
    }).addTo(this.map);
    this.tiles.bringToBack();
  }

  refreshTheme(): void {
    this.refreshBasemap();
    this.drawOutlines();
    this.drawSightLines();
    this.restylePlaces();
  }

  setPinMode(enabled: boolean): void {
    this.pinMode = enabled;
    this.map.getContainer().classList.toggle('pin-mode', enabled);
  }

  setOutlinesVisible(visible: boolean): void {
    if (visible) this.outlineLayer.addTo(this.map);
    else this.map.removeLayer(this.outlineLayer);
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

  setPlaces(places: RenderedPlace[]): void {
    this.places = [...places].sort((a, b) => PLACE_KINDS[a.kind].drawOrder - PLACE_KINDS[b.kind].drawOrder);
    this.placeLayer.clearLayers();
    this.markers = this.places.map((place) => {
      const marker = L.circleMarker([place.lat, place.lon], {
        renderer: this.dataRenderer,
        radius: PLACE_KINDS[place.kind].radius,
        weight: 1.5,
        fillOpacity: 0.95,
      });
      marker.on('mouseover', () =>
        marker
          .bindTooltip(placeTooltipHtml(place, this.variable, this.hour), { direction: 'top', offset: [0, -4] })
          .openTooltip(),
      );
      marker.on('click', () => marker.bindPopup(placePopupHtml(place, this.hour)).openPopup());
      marker.addTo(this.placeLayer);
      return marker;
    });
    this.restylePlaces();
  }

  setVariable(variable: ColorVariable): void {
    this.variable = variable;
    this.restylePlaces();
  }

  setHour(hour: number): void {
    this.hour = hour;
    this.restylePlaces();
  }

  private restylePlaces(): void {
    const ring = cssVar('--ring');
    this.places.forEach((place, index) => {
      const value = place.series[this.variable.key]?.[this.hour] ?? null;
      const hasValue = value !== null;
      this.markers[index].setStyle({
        fillColor: colorFor(value, this.variable),
        color: ring,
        fillOpacity: hasValue ? 0.95 : 0.3,
        dashArray: hasValue ? undefined : '2,2',
      });
    });
  }

  focusPlace(place: RenderedPlace): void {
    const index = this.places.indexOf(place);
    this.map.setView([place.lat, place.lon], Math.max(this.map.getZoom(), 10));
    if (index >= 0) this.markers[index].fire('click');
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
    pinViews.forEach(({ pin, label }) => {
      const marker = L.marker([pin.lat, pin.lon], {
        pane: 'pins',
        draggable: true,
        icon: L.divIcon({ className: 'pin-icon', html: '<span></span>', iconSize: [18, 18], iconAnchor: [9, 9] }),
      });
      marker.bindTooltip(escapeHtml(label), {
        permanent: true,
        direction: 'right',
        offset: [10, 0],
        className: 'pin-label',
      });
      marker.on('click', () => this.callbacks.onPinSelected(pin));
      marker.on('dragend', () => {
        const position = marker.getLatLng();
        this.callbacks.onPinMoved(pin, position.lat, position.lng);
      });
      marker.addTo(this.pinLayer);
    });
    this.drawSightLines();
  }

  private drawSightLines(): void {
    this.sightLineLayer.clearLayers();
    const accent = cssVar('--mark');
    const halo = cssVar('--surface');
    const renderer = this.dataRenderer;
    this.pinViews.forEach(({ line }) => {
      if (!line?.maximum.visible) return;
      L.polyline(line.awayFromSun, { renderer, color: halo, weight: 5, opacity: 0.5, interactive: false }).addTo(
        this.sightLineLayer,
      );
      L.polyline(line.awayFromSun, {
        renderer,
        color: accent,
        weight: 2,
        opacity: 0.45,
        dashArray: '4,5',
        interactive: false,
      }).addTo(this.sightLineLayer);
      L.polyline(line.towardsSun, { renderer, color: halo, weight: 7, opacity: 0.8, interactive: false }).addTo(
        this.sightLineLayer,
      );
      L.polyline(line.towardsSun, { renderer, color: accent, weight: 3, opacity: 1, interactive: false }).addTo(
        this.sightLineLayer,
      );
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
