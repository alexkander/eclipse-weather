#!/usr/bin/env python3
"""
Mapa de iglesias, ermitas, capillas, catedrales, torres, miradores y monumentos
de una región, con datos de OpenStreetMap vía Overpass API.

Ejemplos:
    ./tools/mapa-lugares.py --region "Provincia de Teruel, España"
    ./tools/mapa-lugares.py --centro 40.3456,-1.1065 --radio 40
    ./tools/mapa-lugares.py --region "Teruel" --categorias ermita,mirador,torre

Genera en mapa/:
    lugares-<slug>.geojson   datos crudos
    lugares-<slug>.html      mapa interactivo con selector de categorías
"""

import argparse
import csv
import json
import re
import sys
import time
import unicodedata
import urllib.parse
import urllib.request
import xml.sax.saxutils
from pathlib import Path

# El servidor principal (overpass-api.de) suele devolver 504 por saturación,
# así que se prueban los mirrors en orden.
OVERPASS = [
    "https://overpass.kumi.systems/api/interpreter",
    "https://overpass.private.coffee/api/interpreter",
    "https://overpass-api.de/api/interpreter",
]
NOMINATIM = "https://nominatim.openstreetmap.org/search"
UA = "mapa-lugares/1.0 (script personal; OSM data ODbL)"

# categoría -> (etiqueta, color, grupo de consulta Overpass)
CATEGORIAS = {
    "catedral":  ("Catedrales",  "#8e44ad", "religioso"),
    "iglesia":   ("Iglesias",    "#c0392b", "religioso"),
    "ermita":    ("Ermitas",     "#d35400", "religioso"),
    "capilla":   ("Capillas",    "#e67e22", "religioso"),
    "torre":     ("Torres",      "#16a085", "torre"),
    "mirador":   ("Miradores",   "#2980b9", "mirador"),
    "monumento": ("Monumentos",  "#7f8c8d", "monumento"),
    "otro":      ("Otros",       "#95a5a6", "religioso"),
}

# Cláusulas Overpass por grupo. Ojo: nada de regex en los valores
# (~"^(church|chapel)$") — no usa índice y una provincia entera da 504.
# Con igualdades exactas la misma consulta tarda ~40 s.
CLAUSULAS = {
    "religioso": [
        'nwr["amenity"="place_of_worship"]{filtro}',
        'nwr["building"="church"]',
        'nwr["building"="chapel"]',
        'nwr["building"="cathedral"]',
    ],
    "torre": [
        'nwr["man_made"="tower"]',
        'nwr["historic"="tower"]',
        'nwr["building"="tower"]',
    ],
    "mirador": [
        'nwr["tourism"="viewpoint"]',
    ],
    "monumento": [
        'nwr["historic"="monument"]',
        'nwr["historic"="memorial"]',
        'nwr["historic"="castle"]',
        'nwr["historic"="ruins"]',
        'nwr["historic"="archaeological_site"]',
        'nwr["historic"="wayside_shrine"]',  # peirones y cruces de término
    ],
}


def http(url, data=None, timeout=300):
    req = urllib.request.Request(
        url,
        data=data.encode() if data else None,
        headers={"User-Agent": UA},
    )
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return r.read().decode()


def sin_tildes(s):
    return unicodedata.normalize("NFKD", s).encode("ascii", "ignore").decode().lower()


def slug(s):
    return re.sub(r"[^a-z0-9]+", "-", sin_tildes(s)).strip("-")


def buscar_osm(nombre, limite=5):
    q = urllib.parse.urlencode({"q": nombre, "format": "json", "limit": limite})
    return json.loads(http(f"{NOMINATIM}?{q}", timeout=60))


def resolver_punto(texto):
    """'lat,lon' o nombre de lugar -> (lat, lon, etiqueta)."""
    m = re.fullmatch(r"\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*", texto)
    if m:
        return float(m.group(1)), float(m.group(2)), f"{m.group(1)}, {m.group(2)}"
    print(f"Geocodificando «{texto}» en Nominatim…", file=sys.stderr)
    res = buscar_osm(texto, limite=1)
    if not res:
        raise SystemExit(f"No se encontró {texto!r} en OSM; usa coordenadas lat,lon")
    r = res[0]
    print(f"  → {r['display_name']}", file=sys.stderr)
    return float(r["lat"]), float(r["lon"]), texto


def resolver_region(nombre):
    """Nombre de región -> (osm area id, nombre completo)."""
    for r in buscar_osm(nombre):
        if r["osm_type"] in ("relation", "way"):
            base = 3600000000 if r["osm_type"] == "relation" else 2400000000
            return base + int(r["osm_id"]), r["display_name"]
    raise SystemExit(f"No se encontró ninguna región llamada {nombre!r} en OSM")


def consultar(query):
    ultimo = None
    for url in OVERPASS:
        try:
            return json.loads(http(url, data="data=" + urllib.parse.quote(query)))
        except Exception as e:  # 504, timeout, json inválido...
            ultimo = e
            print(f"  · {url.split('/')[2]} falló ({e}), probando otro…", file=sys.stderr)
            time.sleep(2)
    raise SystemExit(f"Todos los servidores Overpass fallaron: {ultimo}")


def construir_query(ambito, grupos, solo_cristianas):
    filtro = '["religion"="christian"]' if solo_cristianas else ""
    partes = []
    for g in grupos:
        for c in CLAUSULAS[g]:
            partes.append(c.format(filtro=filtro) + f"({ambito});")
    return "[out:json][timeout:300];\n(\n  " + "\n  ".join(partes) + "\n);\nout center tags;"


# Prefijos de nombre que mandan sobre los tags: en OSM casi todas las ermitas
# están como building=chapel o place_of_worship genérico, y solo el nombre
# distingue una ermita de una capilla o de una iglesia.
PREFIJOS = [
    ("catedral", ("catedral", "concatedral", "seu ")),
    ("ermita", ("ermita", "ermitorio", "ermitori", "santuario", "santuari")),
    ("capilla", ("capilla", "capella", "capelleta", "oratorio", "peiron", "peirón")),
    ("iglesia", ("iglesia", "esglesia", "basilica", "colegiata", "parroquia",
                 "convento", "monasterio", "monestir", "abadia")),
    ("torre", ("torre", "torreon", "torreta", "atalaya", "campanario", "campanar")),
    ("mirador", ("mirador", "balcon de", "belvedere")),
]


# man_made=tower incluye antenas y depósitos: ruido puro para esto. Se van
# salvo que el nombre las reclame como torre histórica (regla de PREFIJOS).
TORRES_TECNICAS = {
    "communication", "communications", "radio", "telecommunication", "cell",
    "antenna", "monitoring", "cooling", "lighting", "watertower", "water_tower",
    "diving", "hose", "minaret",
}


def clasificar(t):
    nombre = sin_tildes(t.get("name", ""))
    religioso = t.get("amenity") == "place_of_worship" or t.get("building") in (
        "church", "chapel", "cathedral"
    )

    for cat, prefijos in PREFIJOS:
        if nombre.startswith(prefijos):
            # un "Torre de X" que además es templo se queda como torre solo si
            # no lo han tagueado como lugar de culto
            if cat in ("torre", "mirador") and religioso:
                continue
            return cat

    if t.get("building") == "cathedral":
        return "catedral"
    if t.get("building") == "chapel":
        return "capilla"
    if t.get("building") == "church":
        return "iglesia"
    if religioso:
        # place_of_worship sin building ni nombre reconocible
        return "iglesia" if t.get("religion", "christian") == "christian" else "otro"
    if t.get("man_made") == "tower" or t.get("historic") == "tower" or t.get("building") == "tower":
        if t.get("tower:type") in TORRES_TECNICAS:
            return None
        # una torre sin nombre ni tipo suele ser infraestructura sin taguear
        if "name" not in t and t.get("historic") != "tower":
            return None
        return "torre"
    if t.get("tourism") == "viewpoint":
        return "mirador"
    if t.get("historic"):
        return "monumento"
    return "otro"


def a_geojson(elements, categorias):
    feats, vistos = [], set()
    for e in elements:
        lat = e.get("lat", (e.get("center") or {}).get("lat"))
        lon = e.get("lon", (e.get("center") or {}).get("lon"))
        if lat is None or lon is None:
            continue
        t = e.get("tags", {})
        cat = clasificar(t)
        if cat not in categorias:
            continue
        clave = (t.get("name"), round(lat, 5), round(lon, 5))
        if clave in vistos:
            continue
        vistos.add(clave)
        feats.append(
            {
                "type": "Feature",
                "geometry": {"type": "Point", "coordinates": [lon, lat]},
                "properties": {
                    "id": f"{e['type']}/{e['id']}",
                    "cat": cat,
                    "nombre": t.get("name") or "(sin nombre)",
                    "tipo": t.get("amenity") or t.get("historic") or t.get("man_made")
                    or t.get("tourism")
                    or (t["building"] if t.get("building", "yes") != "yes" else ""),
                    "denominacion": t.get("denomination", ""),
                    "municipio": t.get("addr:city") or t.get("addr:village", ""),
                    "año": t.get("start_date", ""),
                    "elevacion": t.get("ele", ""),
                    "sin_nombre": "name" not in t,
                },
            }
        )
    feats.sort(key=lambda f: (f["properties"]["sin_nombre"], f["properties"]["nombre"]))
    return {"type": "FeatureCollection", "features": feats}


# Chinchetas de Google para el KML: My Maps las reconoce y respeta el color,
# así que cada categoría entra ya coloreada sin tocar nada a mano.
PALETA_KML = {
    "catedral": "purple", "iglesia": "red", "ermita": "orange", "capilla": "ylw",
    "torre": "grn", "mirador": "blu", "monumento": "wht", "otro": "ltblu",
}


def escribir_kml(ruta, gj, titulo, cats):
    esc = xml.sax.saxutils.escape
    L = [
        '<?xml version="1.0" encoding="UTF-8"?>',
        '<kml xmlns="http://www.opengis.net/kml/2.2"><Document>',
        f"<name>{esc(titulo)}</name>",
    ]
    for c in cats:
        L.append(
            f'<Style id="{c}"><IconStyle><scale>1.1</scale><Icon><href>'
            f"https://maps.google.com/mapfiles/kml/paddle/{PALETA_KML[c]}-blank.png"
            "</href></Icon></IconStyle></Style>"
        )
    # una carpeta por categoría: My Maps las importa como capas separadas
    for c in cats:
        feats = [f for f in gj["features"] if f["properties"]["cat"] == c]
        if not feats:
            continue
        L.append(f"<Folder><name>{esc(CATEGORIAS[c][0])}</name>")
        for f in feats:
            p = f["properties"]
            lon, lat = f["geometry"]["coordinates"]
            detalle = " · ".join(
                x for x in (CATEGORIAS[c][0][:-1], p["municipio"], p["denominacion"],
                            p["año"], p["elevacion"] and p["elevacion"] + " m") if x
            )
            L += [
                "<Placemark>",
                f"<name>{esc(p['nombre'])}</name>",
                f"<description>{esc(detalle)} — https://www.openstreetmap.org/{p['id']}</description>",
                f"<styleUrl>#{c}</styleUrl>",
                f"<Point><coordinates>{lon},{lat},0</coordinates></Point>",
                "</Placemark>",
            ]
        L.append("</Folder>")
    L.append("</Document></kml>")
    ruta.write_text("\n".join(L), encoding="utf-8")


def escribir_csv(ruta, gj):
    # utf-8-sig escribe el BOM; sin él, Google Sheets y Excel destrozan los acentos
    with ruta.open("w", newline="", encoding="utf-8-sig") as fh:
        w = csv.writer(fh)
        w.writerow(["nombre", "categoria", "latitud", "longitud", "municipio",
                    "denominacion", "año", "elevacion", "osm"])
        for f in gj["features"]:
            p = f["properties"]
            lon, lat = f["geometry"]["coordinates"]
            w.writerow([p["nombre"], CATEGORIAS[p["cat"]][0], f"{lat:.6f}", f"{lon:.6f}",
                        p["municipio"], p["denominacion"], p["año"], p["elevacion"],
                        f"https://www.openstreetmap.org/{p['id']}"])


HTML = """<!doctype html>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Lugares — __TITULO__</title>
<link rel="stylesheet" href="https://unpkg.com/leaflet@1.9.4/dist/leaflet.css">
<link rel="stylesheet" href="https://unpkg.com/leaflet.markercluster@1.5.3/dist/MarkerCluster.css">
<link rel="stylesheet" href="https://unpkg.com/leaflet.markercluster@1.5.3/dist/MarkerCluster.Default.css">
<style>
  html,body{margin:0;height:100%;font:14px/1.45 system-ui,sans-serif}
  #app{display:flex;height:100%}
  #panel{width:330px;display:flex;flex-direction:column;border-right:1px solid #ddd;background:#fafafa}
  h1{font-size:15px;margin:0;padding:12px;background:#fff;border-bottom:1px solid #ddd}
  h1 small{display:block;font-weight:400;color:#666;margin-top:3px}
  #cats{padding:8px 12px;border-bottom:1px solid #ddd;background:#fff}
  #cats label{display:flex;align-items:center;gap:7px;padding:3px 0;cursor:pointer;user-select:none}
  #cats .dot{width:11px;height:11px;border-radius:50%;border:1.5px solid #fff;box-shadow:0 0 0 1px #bbb}
  #cats .n{margin-left:auto;color:#888;font-size:12px;font-variant-numeric:tabular-nums}
  #cats .acciones{display:flex;gap:10px;margin-top:6px;font-size:12px}
  #cats .acciones a{color:#2980b9;cursor:pointer;text-decoration:underline}
  #buscar{margin:8px 12px;padding:6px 8px;border:1px solid #ccc;border-radius:4px}
  #items{flex:1;overflow:auto}
  .item{padding:7px 12px;border-bottom:1px solid #eee;cursor:pointer;display:flex;gap:8px;align-items:baseline}
  .item:hover{background:#eef4ff}
  .item .dot{width:8px;height:8px;border-radius:50%;flex:none}
  .item span{color:#777;font-size:12px}
  #mapa{flex:1}
  @media(max-width:700px){#app{flex-direction:column}#panel{width:auto;height:46%}}
</style>
<div id="app">
  <div id="panel">
    <h1>__TITULO__<small id="cuenta"></small></h1>
    <div id="cats"></div>
    <input id="buscar" placeholder="Filtrar por nombre…">
    <div id="items"></div>
  </div>
  <div id="mapa"></div>
</div>
<script src="https://unpkg.com/leaflet@1.9.4/dist/leaflet.js"></script>
<script src="https://unpkg.com/leaflet.markercluster@1.5.3/dist/leaflet.markercluster.js"></script>
<script>
const datos = __GEOJSON__, CATS = __CATS__, CENTRO = __CENTRO__;

const mapa = L.map('mapa');
L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png',
  {maxZoom:19, attribution:'&copy; OpenStreetMap'}).addTo(mapa);

// Encuadrar ANTES de añadir capas: Leaflet retrasa el onAdd de cada capa hasta
// que el mapa tiene vista, así que un circulo.getBounds() aquí reventaría con
// "Cannot read properties of undefined (reading 'layerPointToLatLng')".
// L.latLng().toBounds() no necesita mapa: calcula el cuadrado en metros.
mapa.fitBounds(CENTRO
  ? L.latLng(CENTRO.lat, CENTRO.lon).toBounds(CENTRO.radio * 2000)
  : L.latLngBounds(datos.features.map(f => [f.geometry.coordinates[1], f.geometry.coordinates[0]])),
  {padding:[20,20]});

if (CENTRO) {
  L.circle([CENTRO.lat, CENTRO.lon], {radius: CENTRO.radio*1000,
    color:'#333', weight:1, dashArray:'6,6', fill:false}).addTo(mapa);
  L.circleMarker([CENTRO.lat, CENTRO.lon], {radius:7, color:'#000', weight:2, fillColor:'#ff0', fillOpacity:1})
    .addTo(mapa).bindPopup(`<b>${CENTRO.etiqueta}</b><br>centro de la búsqueda · radio ${CENTRO.radio} km`);
}
const cluster = L.markerClusterGroup({maxClusterRadius:45, chunkedLoading:true}).addTo(mapa);

// un marcador por elemento, creado una vez; el filtrado solo cambia qué
// marcadores están dentro del cluster
const marcadores = datos.features.map(f => {
  const p = f.properties, [lon,lat] = f.geometry.coordinates;
  const m = L.circleMarker([lat,lon], {radius:6, color:'#fff', weight:1.5,
    fillColor: CATS[p.cat].color, fillOpacity: p.sin_nombre ? .45 : .95});
  m.bindPopup(`<b>${p.nombre}</b><br>${CATS[p.cat].etiqueta.replace(/e?s$/,'')}
    ${[p.municipio,p.denominacion,p.año,p.elevacion&&p.elevacion+' m'].filter(Boolean).map(x=>' · '+x).join('')}
    <br><small>${lat.toFixed(5)}, ${lon.toFixed(5)}</small>
    <br><a href="https://www.openstreetmap.org/${p.id}" target="_blank">ver en OSM</a>
    · <a href="https://www.google.com/maps?q=${lat},${lon}" target="_blank">Google Maps</a>`);
  return {m, p};
});

const activas = new Set(Object.keys(CATS));
const cajas = {};
const cats = document.getElementById('cats');
for (const [cat, info] of Object.entries(CATS)) {
  const n = marcadores.filter(x => x.p.cat === cat).length;
  if (!n) continue;
  const l = document.createElement('label');
  l.innerHTML = `<input type="checkbox" checked>
    <i class="dot" style="background:${info.color}"></i>${info.etiqueta}<span class="n">${n}</span>`;
  const cb = l.querySelector('input');
  cajas[cat] = cb;
  cb.onchange = () => { cb.checked ? activas.add(cat) : activas.delete(cat); aplicar(); };
  cats.appendChild(l);
}
const acc = document.createElement('div');
acc.className = 'acciones';
acc.innerHTML = '<a id="todas">todas</a><a id="ninguna">ninguna</a>';
cats.appendChild(acc);
acc.querySelector('#todas').onclick = () => marcarTodas(true);
acc.querySelector('#ninguna').onclick = () => marcarTodas(false);
function marcarTodas(v) {
  for (const [cat, cb] of Object.entries(cajas)) { cb.checked = v; v ? activas.add(cat) : activas.delete(cat); }
  aplicar();
}

const buscar = document.getElementById('buscar');
const items = document.getElementById('items');
const cuenta = document.getElementById('cuenta');

function aplicar() {
  const q = buscar.value.trim().toLowerCase();
  const vis = marcadores.filter(x => activas.has(x.p.cat) && x.p.nombre.toLowerCase().includes(q));

  cluster.clearLayers();
  cluster.addLayers(vis.map(x => x.m));
  cuenta.textContent = `${vis.length} de ${marcadores.length} lugares · datos © OpenStreetMap`;

  items.innerHTML = '';
  const frag = document.createDocumentFragment();
  vis.slice(0, 500).forEach(({m, p}) => {
    const d = document.createElement('div');
    d.className = 'item';
    d.innerHTML = `<i class="dot" style="background:${CATS[p.cat].color}"></i>
      <div><b>${p.nombre}</b><br><span>${[p.municipio,p.denominacion].filter(Boolean).join(' · ')||p.tipo}</span></div>`;
    d.onclick = () => { mapa.setView(m.getLatLng(), 17); cluster.zoomToShowLayer(m, () => m.openPopup()); };
    frag.appendChild(d);
  });
  if (vis.length > 500) {
    const d = document.createElement('div');
    d.className = 'item';
    d.innerHTML = `<span>… y ${vis.length - 500} más; afina el filtro para verlos en la lista.</span>`;
    frag.appendChild(d);
  }
  items.appendChild(frag);
}

buscar.oninput = aplicar;
aplicar();
</script>
"""


def main():
    ap = argparse.ArgumentParser(
        description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter
    )
    g = ap.add_mutually_exclusive_group(required=True)
    g.add_argument("--region", help='nombre OSM, ej. "Provincia de Teruel, España"')
    g.add_argument("--centro", help='"lat,lon" o nombre de pueblo, para búsqueda por radio')
    ap.add_argument("--radio", type=float, default=25, help="km, solo con --centro (def. 25)")
    ap.add_argument(
        "--categorias",
        default="todas",
        help="lista separada por comas: " + ",".join(CATEGORIAS) + " (def. todas)",
    )
    ap.add_argument("--todas-religiones", action="store_true", help="no filtrar a cristianas")
    ap.add_argument("--salida", default="mapa", help="directorio de salida (def. mapa/)")
    a = ap.parse_args()

    if a.categorias == "todas":
        cats = list(CATEGORIAS)
    else:
        cats = [c.strip().lower() for c in a.categorias.split(",") if c.strip()]
        desconocidas = [c for c in cats if c not in CATEGORIAS]
        if desconocidas:
            raise SystemExit(
                f"Categoría desconocida: {', '.join(desconocidas)}. "
                f"Válidas: {', '.join(CATEGORIAS)}"
            )
    grupos = sorted({CATEGORIAS[c][2] for c in cats})

    if a.region:
        print(f"Resolviendo «{a.region}» en Nominatim…", file=sys.stderr)
        area, titulo = resolver_region(a.region)
        print(f"  → {titulo}", file=sys.stderr)
        ambito, nombre, centro = f"area:{area}", a.region, None
    else:
        lat, lon, etiqueta = resolver_punto(a.centro)
        ambito = f"around:{int(a.radio * 1000)},{lat},{lon}"
        titulo = f"{a.radio:g} km alrededor de {etiqueta}"
        nombre = f"{etiqueta}-{a.radio:g}km"
        centro = {"lat": lat, "lon": lon, "radio": a.radio, "etiqueta": etiqueta}

    print("Consultando Overpass (puede tardar un minuto)…", file=sys.stderr)
    datos = consultar(construir_query(ambito, grupos, not a.todas_religiones))
    gj = a_geojson(datos.get("elements", []), set(cats))
    if not gj["features"]:
        raise SystemExit("Sin resultados: revisa el nombre de la región o amplía el radio.")

    conteo = {}
    for f in gj["features"]:
        conteo[f["properties"]["cat"]] = conteo.get(f["properties"]["cat"], 0) + 1
    print(f"  → {len(gj['features'])} lugares", file=sys.stderr)
    for c in CATEGORIAS:
        if conteo.get(c):
            print(f"      {CATEGORIAS[c][0]:<12} {conteo[c]:>4}", file=sys.stderr)

    tabla = {c: {"etiqueta": CATEGORIAS[c][0], "color": CATEGORIAS[c][1]} for c in cats}
    out = Path(a.salida)
    out.mkdir(parents=True, exist_ok=True)
    base = out / f"lugares-{slug(nombre)}"
    base.with_suffix(".geojson").write_text(json.dumps(gj, ensure_ascii=False, indent=1))
    base.with_suffix(".html").write_text(
        HTML.replace("__TITULO__", titulo)
        .replace("__GEOJSON__", json.dumps(gj, ensure_ascii=False))
        .replace("__CATS__", json.dumps(tabla, ensure_ascii=False))
        .replace("__CENTRO__", json.dumps(centro, ensure_ascii=False))
    )
    presentes = [c for c in cats if conteo.get(c)]
    escribir_kml(base.with_suffix(".kml"), gj, titulo, presentes)
    escribir_csv(base.with_suffix(".csv"), gj)

    print(
        f"\n{base}.geojson"
        f"\n{base}.html   ← ábrelo en el navegador"
        f"\n{base}.kml    ← impórtalo en Google My Maps (mymaps.google.com)"
        f"\n{base}.csv    ← alternativa para My Maps / Sheets",
        file=sys.stderr,
    )
    if len(gj["features"]) > 2000:
        print(
            f"\nOjo: {len(gj['features'])} puntos y My Maps admite 2.000 por capa "
            "(10.000 por mapa). Divide con --categorias.",
            file=sys.stderr,
        )


if __name__ == "__main__":
    main()
