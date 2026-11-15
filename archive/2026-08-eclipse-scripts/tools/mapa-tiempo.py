#!/usr/bin/env python3
"""
Mapa navegable del pronóstico meteorológico de los núcleos de población de
varias provincias, hora a hora y día a día.

Pensado para elegir sitio de observación: la pregunta que responde el mapa es
«¿dónde va a estar despejado a tal hora?», así que el color codifica siempre
estorbo para ver el cielo (más oscuro = peor), y la temperatura y el viento
van de acompañamiento en el tooltip.

Ejemplos:
    ./tools/mapa-tiempo.py --pasados 2 --dias 1      # anteayer, ayer y hoy
    ./tools/mapa-tiempo.py --dias 5 --lugares city,town
    ./tools/mapa-tiempo.py --provincia "Provincia de Teruel, España" --dias 2
    ./tools/mapa-tiempo.py --instante 1786559511          # centrar en el eclipse
    ./tools/mapa-tiempo.py --fuente meteoblue --lugares city   # contraste, lento

Genera en mapa/:
    tiempo-<slug>.geojson   núcleos + series horarias crudas
    tiempo-<slug>.html      la app: mapa + línea de tiempo

Fuentes:
    openmeteo  (por defecto) api.open-meteo.com — modelos ICON/AROME/IFS/GFS de
               las agencias nacionales. Sin API key, cientos de puntos por
               petición, paso horario, nubosidad por capas en %.
    meteoblue  scraping de las páginas públicas de meteoblue.com. Su robots.txt
               no prohíbe nada, pero solo da paso de 3 h, la nubosidad únicamente
               como texto del pictograma, y exige UNA petición por localidad, así
               que Cloudflare acaba metiendo challenge. Úsalo para contrastar unos
               pocos finalistas, no para pintar provincias enteras.
"""

import argparse
import json
import math
import re
import sys
import time
import unicodedata
import urllib.error
import urllib.parse
import urllib.request
from html.parser import HTMLParser
from pathlib import Path

# Igual que en mapa-lugares.py: el servidor principal suele devolver 504 por
# saturación, así que se prueban los mirrors en orden.
OVERPASS = [
    "https://overpass.kumi.systems/api/interpreter",
    "https://overpass.private.coffee/api/interpreter",
    "https://overpass-api.de/api/interpreter",
]
NOMINATIM = "https://nominatim.openstreetmap.org/search"
OPENMETEO = "https://api.open-meteo.com/v1/forecast"
METEOBLUE = "https://www.meteoblue.com/en/weather/week"

UA = "mapa-tiempo/1.0 (script personal; datos OSM ODbL)"
# meteoblue.com sirve el HTML a un navegador normal; con el UA de script devuelve
# challenge de Cloudflare.
UA_NAVEGADOR = (
    "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 "
    "(KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36"
)

PROVINCIAS_DEF = [
    "Provincia de Zaragoza, España",
    "Provincia de Teruel, España",
    "Provincia de Soria, España",
    "Provincia de Guadalajara, España",
]

# Cuántas localidades entran en una sola petición a Open-Meteo. El límite libre
# (600/min) no cuenta peticiones sino coste ponderado por localidades: con lotes
# de 100 salta el 429 a la séptima llamada. 50 + pausa de 6 s se queda dentro.
LOTE = 50
PAUSA_LOTE = 6.0

# place -> (etiqueta, radio del círculo en px). El orden importa: manda la
# prioridad de dibujado, para que un pueblo no tape a una capital.
LUGARES = {
    "city": ("Ciudades", 8),
    "town": ("Pueblos grandes", 6),
    "village": ("Pueblos", 4.5),
    "hamlet": ("Aldeas", 3.5),
}

# Variables que colorean el mapa. Todas comparten una única rampa secuencial de
# un solo tono (azul) porque solo se muestra una a la vez; `invertir` marca las
# que van al revés (más visibilidad = mejor = más claro), de modo que en TODAS
# el extremo oscuro significa lo mismo: peor para observar.
VARIABLES = {
    "cloud_cover":              ("Nubosidad total", "%", [10, 30, 60, 85], False),
    "cloud_cover_low":          ("Nubes bajas", "%", [5, 15, 40, 70], False),
    "cloud_cover_mid":          ("Nubes medias", "%", [10, 30, 60, 85], False),
    "cloud_cover_high":         ("Nubes altas", "%", [10, 30, 60, 85], False),
    "visibility":               ("Visibilidad", "km", [5, 10, 20, 40], True),
    "precipitation_probability": ("Prob. precipitación", "%", [5, 20, 50, 75], False),
}
# Acompañamiento: no colorean, salen en el tooltip y en la tabla.
EXTRAS = {
    "temperature_2m": ("Temperatura", "°C"),
    "wind_speed_10m": ("Viento", "km/h"),
    "wind_direction_10m": ("Dirección", "°"),
}


def http(url, data=None, timeout=300, navegador=False):
    req = urllib.request.Request(
        url,
        data=data.encode() if data else None,
        headers={"User-Agent": UA_NAVEGADOR if navegador else UA},
    )
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return r.read().decode()


def sin_tildes(s):
    return unicodedata.normalize("NFKD", s).encode("ascii", "ignore").decode().lower()


def slug(s):
    return re.sub(r"[^a-z0-9]+", "-", sin_tildes(s)).strip("-")


ARTICULOS = {"de", "del", "la", "las", "los", "el", "y"}


def clave_nombre(s):
    """Nombre -> palabras significativas EN ORDEN, sin tildes ni artículos.

    Los topónimos se teclean a mano y casi nunca coinciden literalmente con OSM:
    «Segura de Baños» tiene que encontrar «Segura de los Baños». Quitar los
    artículos resuelve eso.

    El orden se conserva a propósito: con conjuntos, «Segura de los Baños» y
    «Baños de Segura» —dos pueblos distintos de Teruel— son idénticos, y marcar
    el que no es echa a perder justo lo que se quería destacar.
    """
    palabras = re.findall(r"[a-z0-9]+", sin_tildes(s))
    fuertes = tuple(p for p in palabras if p not in ARTICULOS)
    return fuertes or tuple(palabras)


def subsecuencia(a, b):
    """¿Aparecen todas las palabras de `a` dentro de `b`, en el mismo orden?"""
    it = iter(b)
    return all(p in it for p in a)


def marcar_destacados(nucleos, nombres):
    """Marca `destacado` en los núcleos pedidos. Devuelve los que no se hallaron."""
    sin_hallar = []
    for pedido in nombres:
        objetivo = clave_nombre(pedido)
        exactos = [n for n in nucleos if clave_nombre(n["nombre"]) == objetivo]
        # sin coincidencia exacta, vale que lo pedido aparezca en orden dentro del
        # nombre real: «Pozuel Ariza» ⊂ «Pozuel de Ariza»
        hallados = exactos or [
            n for n in nucleos
            if objetivo and objetivo != clave_nombre(n["nombre"])
            and subsecuencia(objetivo, clave_nombre(n["nombre"]))
        ]
        if not hallados:
            sin_hallar.append(pedido)
            continue
        if len(hallados) > 1:
            print(f"  AVISO: «{pedido}» encaja con {len(hallados)} núcleos; "
                  f"se destacan todos. Afina el nombre si sobra alguno.",
                  file=sys.stderr)
        for n in hallados:
            n["destacado"] = True
        etiquetas = ", ".join(f"{n['nombre']} ({n['provincia']})" for n in hallados)
        print(f"  destacado «{pedido}» → {etiquetas}", file=sys.stderr)
    return sin_hallar


def grados(txt):
    """'40.840632N', '1.190836W', '-1.190836' -> grados decimales con signo."""
    t = txt.strip().upper().replace(",", ".")
    m = re.fullmatch(r"([+-]?\d+(?:\.\d+)?)\s*([NSEW]?)", t)
    if not m:
        raise SystemExit(f"Coordenada no entendida: {txt!r} (usa 40.84N o -1.19)")
    v, hemi = float(m.group(1)), m.group(2)
    if hemi in ("S", "W"):
        v = -abs(v)
    return v


def rumbo(lat, lon, azimut, km, pasos=64):
    """Geodésica desde (lat,lon) con azimut inicial dado, durante `km`.

    Se calcula sobre la esfera y no como recta en la proyección: en Web Mercator
    una recta de pantalla NO es una dirección constante sobre el terreno, y a
    100 km y 41° de latitud la diferencia ya es de kilómetros. Cada punto se
    obtiene desde el origen, así que la línea es el gran círculo de verdad.
    """
    R = 6371.0088  # radio medio terrestre, km
    lat1, lon1, az = math.radians(lat), math.radians(lon), math.radians(azimut)
    pts = []
    for i in range(pasos + 1):
        d = (km * i / pasos) / R
        lat2 = math.asin(math.sin(lat1) * math.cos(d)
                         + math.cos(lat1) * math.sin(d) * math.cos(az))
        lon2 = lon1 + math.atan2(math.sin(az) * math.sin(d) * math.cos(lat1),
                                 math.cos(d) - math.sin(lat1) * math.sin(lat2))
        pts.append([round(math.degrees(lat2), 6), round(math.degrees(lon2), 6)])
    return pts


def parsear_linea(spec, atras=0.0):
    """'40.840632N,1.190836W,284.5,100[,etiqueta]' -> dict listo para el HTML.

    `atras` prolonga la traza en sentido contrario al azimut. Se devuelve como
    tramo aparte, no concatenado: lo que queda a la espalda del observador NO es
    línea de visión al Sol, y pintarlo igual que el tramo útil induciría a error.
    """
    partes = [p.strip() for p in spec.split(",")]
    if len(partes) < 4:
        raise SystemExit(
            f"--linea mal formada: {spec!r}\n"
            "Formato: LAT,LON,AZIMUT,KM[,etiqueta]  "
            "p.ej. 40.840632N,1.190836W,284.5,100,visual al Sol"
        )
    lat, lon = grados(partes[0]), grados(partes[1])
    try:
        az, km = float(partes[2]), float(partes[3])
    except ValueError:
        raise SystemExit(f"--linea: azimut y km deben ser números, no {partes[2:4]}")
    etiqueta = ", ".join(partes[4:]) if len(partes) > 4 else f"{az:g}° · {km:g} km"
    pts = rumbo(lat, lon, az, km)
    # marcas de distancia con paso adaptado a la longitud: fijarlo en 20 km deja
    # una sola marca en una traza de 30 km y satura una de 300
    paso = next((p for p in (1, 2, 5, 10, 20, 25, 50, 100) if km / p <= 6), 200)
    ticks = [{"km": d, "punto": rumbo(lat, lon, az, d, 1)[-1]}
             for d in range(paso, int(km) + 1, paso)]
    detras = rumbo(lat, lon, (az + 180) % 360, atras) if atras > 0 else []
    return {"puntos": pts, "atras": detras, "km_atras": atras,
            "etiqueta": etiqueta, "origen": [lat, lon],
            "azimut": az, "km": km, "ticks": ticks}


def resolver_region(nombre):
    """Nombre de región -> (id de área Overpass, nombre completo, contorno).

    Vía Nominatim, no con area["name"=...] dentro de Overpass: buscar el área por
    nombre no usa índice y las cuatro provincias juntas dan 504 (comprobado).

    De paso trae el contorno con polygon_geojson, que sale gratis en la misma
    petición y evita pedirle a Overpass las relaciones completas. El umbral de
    simplificación recorta los vértices: el contorno crudo de una provincia son
    cientos de KB y a escala de mapa regional no se distingue del simplificado.
    """
    q = urllib.parse.urlencode(
        {
            "q": nombre,
            "format": "json",
            "limit": 5,
            "polygon_geojson": 1,
            "polygon_threshold": 0.004,
        }
    )
    for r in json.loads(http(f"{NOMINATIM}?{q}", timeout=60)):
        if r["osm_type"] == "relation":
            return 3600000000 + int(r["osm_id"]), r["display_name"], r.get("geojson")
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


def pedir_nucleos(provincias, tipos, cache):
    """[(nombre de provincia)] -> lista de núcleos con provincia asignada.

    Una consulta por provincia: las cuatro en una sola petición se pasan del
    timeout aunque las áreas vengan ya resueltas.

    El resultado se cachea en disco porque Overpass tarda entre 6 s y 3 min por
    provincia y devuelve 504 con frecuencia; sin caché, cada reintento del script
    vuelve a pagar ese peaje.
    """
    nucleos, vistos, limites = [], set(), []
    if cache:
        cache.mkdir(parents=True, exist_ok=True)
    for nombre in provincias:
        print(f"Resolviendo «{nombre}» en Nominatim…", file=sys.stderr)
        area, completo, contorno = resolver_region(nombre)
        print(f"  → {completo}", file=sys.stderr)
        corto = completo.split(",")[0].strip()
        if contorno:
            limites.append({"nombre": corto, "geom": contorno})
        else:
            print(f"  (sin contorno para {corto})", file=sys.stderr)
        partes = "".join(f'node["place"="{t}"](area:{area});' for t in tipos)
        fich = cache / f"overpass-{area}-{slug(','.join(tipos))}.json" if cache else None
        if fich and fich.exists():
            datos = json.loads(fich.read_text(encoding="utf-8"))
            print(f"  desde caché ({fich.name})…", file=sys.stderr, end=" ", flush=True)
        else:
            print("  consultando Overpass…", file=sys.stderr, end=" ", flush=True)
            datos = consultar(f"[out:json][timeout:600];({partes});out center;")
            if fich:
                fich.write_text(json.dumps(datos), encoding="utf-8")
        n = 0
        for e in datos.get("elements", []):
            t = e.get("tags", {})
            if not t.get("name") or e.get("lat") is None:
                continue
            clave = (t["name"], round(e["lat"], 4), round(e["lon"], 4))
            if clave in vistos:
                continue
            vistos.add(clave)
            pob = t.get("population", "")
            nucleos.append(
                {
                    "nombre": t["name"],
                    "lat": round(e["lat"], 5),
                    "lon": round(e["lon"], 5),
                    "place": t["place"],
                    "provincia": corto,
                    "poblacion": int(pob) if pob.isdigit() else None,
                }
            )
            n += 1
        print(f"{n} núcleos", file=sys.stderr)
        time.sleep(1.1)  # cortesía con Nominatim
    orden = list(LUGARES)
    nucleos.sort(key=lambda x: (orden.index(x["place"]), sin_tildes(x["nombre"])))
    return nucleos, limites


# ---------------------------------------------------------------- Open-Meteo

def pronostico_openmeteo(nucleos, dias, pasados, modelo):
    """Rellena cada núcleo con sus series horarias. Devuelve la rejilla de horas.

    Open-Meteo admite varias localizaciones por petición (lat/lon separadas por
    comas) y responde una lista en el mismo orden.

    `pasados` (past_days) trae días ya transcurridos. Ojo con qué son esos datos:
    no son observaciones de estación sino el análisis del modelo para esas horas.
    El archivo de observaciones (ERA5) va unos 5 días por detrás, así que para
    ayer y anteayer esto es lo único que hay.
    """
    campos = list(VARIABLES) + list(EXTRAS)
    horas = None
    for i in range(0, len(nucleos), LOTE):
        lote = nucleos[i:i + LOTE]
        q = urllib.parse.urlencode(
            {
                "latitude": ",".join(str(n["lat"]) for n in lote),
                "longitude": ",".join(str(n["lon"]) for n in lote),
                "hourly": ",".join(campos),
                "timezone": "UTC",
                "forecast_days": dias,
                **({"past_days": pasados} if pasados else {}),
                **({"models": modelo} if modelo else {}),
            }
        )
        print(
            f"  Open-Meteo {i + 1}-{i + len(lote)} de {len(nucleos)}…",
            file=sys.stderr, end=" ", flush=True,
        )
        resp = pedir_con_reintento(f"{OPENMETEO}?{q}")
        if isinstance(resp, dict):  # una sola localización -> objeto, no lista
            resp = [resp]
        for n, r in zip(lote, resp):
            h = r.get("hourly", {})
            if horas is None:
                horas = h["time"]
            n["elevacion"] = r.get("elevation")
            n["serie"] = {c: redondear(c, h.get(c) or []) for c in campos}
        print("ok", file=sys.stderr)
        if i + LOTE < len(nucleos):
            time.sleep(PAUSA_LOTE)
    return horas or []


def pedir_con_reintento(url, intentos=8):
    """GET con espera ante los fallos transitorios de Open-Meteo.

    Ninguno de estos es un error de verdad: el 429 es la cuota por minuto y el
    503 es sobrecarga momentánea del servicio; los dos se recuperan solos. Lo que
    no se recupera es abortar la corrida cuando ya se llevan 900 localidades
    descargadas, así que se espera y se reintenta.
    """
    for n in range(intentos):
        try:
            return json.loads(http(url, timeout=120))
        except urllib.error.HTTPError as e:
            cuerpo = e.read().decode()[:300]
            if e.code not in (429, 500, 502, 503, 504) or n == intentos - 1:
                raise SystemExit(f"\nOpen-Meteo devolvió {e.code}: {cuerpo}")
            espera = 62 if "inutely" in cuerpo else 10 * (n + 1)
            print(f"{e.code}, esperando {espera}s…", file=sys.stderr, end=" ", flush=True)
            time.sleep(espera)
        except (urllib.error.URLError, TimeoutError) as e:
            if n == intentos - 1:
                raise SystemExit(f"\nOpen-Meteo inalcanzable: {e}")
            print(f"red ({e}), reintento…", file=sys.stderr, end=" ", flush=True)
            time.sleep(10 * (n + 1))
    raise SystemExit("Open-Meteo: demasiados reintentos")


def redondear(campo, valores):
    """Enteros para que el JSON embebido no se dispare de tamaño."""
    out = []
    for v in valores:
        if v is None:
            out.append(None)
        elif campo == "visibility":
            out.append(round(v / 1000))  # m -> km
        else:
            out.append(round(v))
    return out


# ----------------------------------------------------------------- meteoblue

class TablaMeteoblue(HTMLParser):
    """Extrae la three-hourly-table de una página semanal de meteoblue.

    La página no lleva JSON embebido: los datos están en el HTML como filas
    <tr class="times|temperatures|windspeeds|precips|…">. La nubosidad solo
    existe como alt del pictograma, no como número.
    """

    def __init__(self):
        super().__init__()
        self.en_tabla = False
        self.fila = None
        self.horas, self.cielo, self.temp, self.viento, self.precip = [], [], [], [], []
        self._texto = []

    def handle_starttag(self, tag, attrs):
        a = dict(attrs)
        clases = a.get("class", "")
        if tag == "table" and "three-hourly-view" in clases:
            self.en_tabla = True
        elif not self.en_tabla:
            return
        elif tag == "tr":
            self.fila = clases
            self._texto = []
        elif tag == "time" and self.fila and "times" in self.fila and a.get("datetime"):
            self.horas.append(a["datetime"])
        elif tag == "img" and self.fila and "icons" in self.fila and a.get("alt"):
            self.cielo.append(a["alt"])

    def handle_endtag(self, tag):
        if tag == "table" and self.en_tabla:
            self.en_tabla = False
        elif tag == "tr" and self.en_tabla:
            txt = " ".join(self._texto)
            if self.fila and "temperatures" in self.fila:
                self.temp = [int(x) for x in re.findall(r"(-?\d+)°", txt)]
            elif self.fila and "windspeeds" in self.fila:
                self.viento = re.findall(r"\d+-(\d+)", txt)
            elif self.fila and "precips" in self.fila and not self.precip:
                self.precip = re.findall(r"([\d.]+)\s*mm", txt)
            self.fila = None

    def handle_data(self, data):
        if self.en_tabla and self.fila:
            self._texto.append(data.strip())


def pronostico_meteoblue(nucleos, dias, pausa):
    """Scraping de meteoblue: UNA petición por localidad y por día.

    Devuelve la rejilla de horas (paso 3 h). Deja `serie` con las mismas claves
    que Open-Meteo para que el HTML no tenga que distinguir, pero solo puede
    rellenar nubosidad total (estimada del pictograma), temperatura y viento.
    """
    rejilla, total = [], len(nucleos) * dias
    hecho = 0
    for n in nucleos:
        # meteoblue acepta la URL por coordenadas: 40.913N-0.831E (la longitud
        # oeste va como negativa con sufijo E). Así no hace falta el id GeoNames.
        punto = f"{n['lat']}N{n['lon']}E"
        porhora = {}
        for d in range(1, dias + 1):
            hecho += 1
            print(f"  meteoblue {hecho}/{total} {n['nombre']} día {d}…",
                  file=sys.stderr, end=" ", flush=True)
            try:
                html = http(f"{METEOBLUE}/{punto}?day={d}", timeout=60, navegador=True)
            except urllib.error.HTTPError as e:
                print(f"HTTP {e.code}", file=sys.stderr)
                if e.code == 403:
                    print(
                        "    Cloudflare ha metido challenge: baja el ritmo con "
                        "--pausa o reduce el número de localidades.",
                        file=sys.stderr,
                    )
                time.sleep(pausa)
                continue
            p = TablaMeteoblue()
            p.feed(html)
            for j, iso in enumerate(p.horas):
                # el datetime viene con offset local (+02:00); a UTC y sin tz
                t = utc_desde_iso(iso)
                porhora[t] = {
                    "cloud_cover": nubosidad_de_texto(p.cielo[j]) if j < len(p.cielo) else None,
                    "temperature_2m": p.temp[j] if j < len(p.temp) else None,
                    "wind_speed_10m": int(p.viento[j]) if j < len(p.viento) else None,
                }
                n.setdefault("cielo_txt", {})[t] = p.cielo[j] if j < len(p.cielo) else ""
            print("ok", file=sys.stderr)
            time.sleep(pausa)
        for t in porhora:
            if t not in rejilla:
                rejilla.append(t)
        n["_porhora"] = porhora
    rejilla.sort()
    for n in nucleos:
        ph = n.pop("_porhora", {})
        n["serie"] = {
            c: [(ph.get(t) or {}).get(c) for t in rejilla]
            for c in list(VARIABLES) + list(EXTRAS)
        }
        n["cielo"] = [(n.get("cielo_txt") or {}).get(t, "") for t in rejilla]
        n.pop("cielo_txt", None)
    return rejilla


def utc_desde_iso(iso):
    """'2026-08-12T18:00:00+02:00' -> '2026-08-12T16:00' (UTC, sin tz)."""
    from datetime import datetime, timezone

    return (
        datetime.fromisoformat(iso)
        .astimezone(timezone.utc)
        .strftime("%Y-%m-%dT%H:%M")
    )


# El pictograma de meteoblue es lo único que dice algo de nubes en el HTML.
# Esto es una traducción grosera a % — no es un dato numérico de verdad, y por
# eso el mapa lo marca como estimado.
NUBOSIDAD_TXT = [
    ("cloudless", 0), ("clear but hazy", 10), ("clear", 5),
    ("few low clouds", 20), ("few clouds", 20),
    ("mixed with", 50), ("partly", 50), ("scattered", 50),
    ("overcast", 95), ("cloudy", 80), ("rain", 90), ("snow", 90),
    ("thunderstorm", 90), ("fog", 100),
]


def nubosidad_de_texto(txt):
    t = (txt or "").lower()
    for clave, valor in NUBOSIDAD_TXT:
        if clave in t:
            return valor
    return None


# ---------------------------------------------------------------------- HTML

HTML = r"""<!doctype html>
<html lang="es" data-tema="claro">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Tiempo — __TITULO__</title>
<link rel="stylesheet" href="https://unpkg.com/leaflet@1.9.4/dist/leaflet.css">
<style>
  :root{
    color-scheme:light;
    --plano:#f9f9f7; --superficie:#fcfcfb; --tinta:#0b0b0b; --tinta2:#52514e;
    --tenue:#898781; --linea:#e1e0d9; --borde:rgba(11,11,11,.10);
    --s1:#86b6ef; --s2:#5598e7; --s3:#2a78d6; --s4:#1c5cab; --s5:#104281;
    --nulo:#c3c2b7; --acento:#2a78d6; --anillo:#fcfcfb; --marca:#eb6834;
  }
  @media (prefers-color-scheme:dark){
    :root:not([data-tema="claro"]){
      color-scheme:dark;
      --plano:#0d0d0d; --superficie:#1a1a19; --tinta:#fff; --tinta2:#c3c2b7;
      --tenue:#898781; --linea:#2c2c2a; --borde:rgba(255,255,255,.10);
      --s1:#b7d3f6; --s2:#86b6ef; --s3:#3987e5; --s4:#256abf; --s5:#184f95;
      --nulo:#52514e; --acento:#3987e5; --anillo:#1a1a19; --marca:#d95926;
    }
  }
  :root[data-tema="oscuro"]{
    color-scheme:dark;
    --plano:#0d0d0d; --superficie:#1a1a19; --tinta:#fff; --tinta2:#c3c2b7;
    --tenue:#898781; --linea:#2c2c2a; --borde:rgba(255,255,255,.10);
    --s1:#b7d3f6; --s2:#86b6ef; --s3:#3987e5; --s4:#256abf; --s5:#184f95;
    --nulo:#52514e; --acento:#3987e5; --anillo:#1a1a19; --marca:#d95926;
  }
  *{box-sizing:border-box}
  html,body{margin:0;height:100%;font:14px/1.45 system-ui,-apple-system,"Segoe UI",sans-serif;
    background:var(--plano);color:var(--tinta)}
  #app{display:flex;flex-direction:column;height:100%}
  header{background:var(--superficie);border-bottom:1px solid var(--linea);padding:10px 14px;
    display:flex;gap:16px;align-items:center;flex-wrap:wrap}
  h1{font-size:15px;margin:0;font-weight:600}
  h1 small{display:block;font-weight:400;color:var(--tinta2);font-size:12px;margin-top:2px}
  .crece{flex:1}
  button,select{font:inherit;color:var(--tinta);background:var(--superficie);
    border:1px solid var(--linea);border-radius:6px;padding:5px 10px;cursor:pointer}
  button:hover{border-color:var(--acento)}
  button:disabled{opacity:.4;cursor:default}
  button.on{background:var(--acento);border-color:var(--acento);color:#fff}
  #reloj{font-size:15px;font-weight:600;font-variant-numeric:tabular-nums;white-space:nowrap}
  #reloj small{display:block;font-weight:400;font-size:12px;color:var(--tinta2)}
  #barra{display:flex;gap:8px;align-items:center;padding:8px 14px;background:var(--superficie);
    border-bottom:1px solid var(--linea)}
  #linea{flex:1;accent-color:var(--acento)}
  #cuerpo{flex:1;display:flex;min-height:0}
  #lateral{width:300px;display:flex;flex-direction:column;border-right:1px solid var(--linea);
    background:var(--superficie)}
  #leyenda{padding:10px 14px;border-bottom:1px solid var(--linea)}
  #leyenda .t{font-size:12px;color:var(--tinta2);margin-bottom:6px}
  #leyenda .fila{display:flex;align-items:center;gap:8px;padding:2px 0;font-size:12.5px}
  #leyenda .pt{width:13px;height:13px;border-radius:50%;border:1.5px solid var(--anillo);
    box-shadow:0 0 0 1px var(--borde);flex:none}
  #tablaCab{padding:8px 14px 4px;font-size:12px;color:var(--tinta2);
    border-bottom:1px solid var(--linea)}
  #tabla{flex:1;overflow:auto}
  .fila-t{display:flex;gap:8px;align-items:center;padding:6px 14px;
    border-bottom:1px solid var(--linea);cursor:pointer}
  .fila-t:hover{background:var(--plano)}
  .fila-t .pt{width:10px;height:10px;border-radius:50%;flex:none;
    border:1.5px solid var(--anillo);box-shadow:0 0 0 1px var(--borde)}
  .fila-t b{font-weight:600}
  .fila-t .sub{color:var(--tenue);font-size:11.5px}
  .fila-t .v{margin-left:auto;font-variant-numeric:tabular-nums;font-weight:600}
  #mapa{flex:1;background:var(--plano)}
  /* Leaflet pinta popups, tooltips y controles en blanco fijo; sin esto el modo
     oscuro sale a parches. */
  .leaflet-container{background:var(--plano)}
  .leaflet-popup-content-wrapper,.leaflet-popup-tip,.leaflet-tooltip{
    background:var(--superficie);color:var(--tinta);box-shadow:0 2px 12px rgba(0,0,0,.28)}
  .leaflet-tooltip{border:1px solid var(--linea)}
  .leaflet-tooltip-top:before{border-top-color:var(--linea)}
  .leaflet-popup-content{font:13px/1.5 system-ui,sans-serif}
  .leaflet-popup-content table{border-collapse:collapse;margin-top:5px}
  .leaflet-popup-content td{padding:1px 8px 1px 0;font-variant-numeric:tabular-nums}
  .leaflet-popup-content td:first-child,.leaflet-popup-content .sec{color:var(--tinta2)}
  .leaflet-popup-content a{color:var(--acento)}
  .leaflet-bar a{background:var(--superficie);color:var(--tinta);border-bottom-color:var(--linea)}
  .leaflet-bar a:hover{background:var(--plano);color:var(--tinta)}
  .leaflet-control-attribution{background:var(--superficie);color:var(--tenue)}
  .leaflet-control-attribution a{color:var(--tinta2)}
  /* nombre de provincia: tinta neutra con halo, para leerse sobre cualquier
     tesela sin necesidad de una caja que tape marcas */
  .etiq-prov{pointer-events:none;text-align:center;font-size:12px;font-weight:600;
    letter-spacing:.06em;text-transform:uppercase;color:var(--tinta2);
    text-shadow:0 0 3px var(--superficie),0 0 3px var(--superficie),0 0 6px var(--superficie)}
  .etiq-linea{pointer-events:none;font-size:11px;font-weight:700;color:var(--marca);
    white-space:nowrap;text-align:center;
    text-shadow:0 0 3px var(--superficie),0 0 3px var(--superficie),0 0 6px var(--superficie)}
  .etiq-km{pointer-events:none;font-size:10px;font-weight:600;color:var(--marca);
    font-variant-numeric:tabular-nums;white-space:nowrap;
    text-shadow:0 0 3px var(--superficie),0 0 3px var(--superficie)}
  .etiq-dest{pointer-events:none;font-size:12px;font-weight:700;color:var(--marca);
    white-space:nowrap;
    text-shadow:0 0 3px var(--superficie),0 0 3px var(--superficie),0 0 6px var(--superficie)}
  .aviso{padding:8px 14px;font-size:12px;color:var(--tinta2);background:var(--plano);
    border-bottom:1px solid var(--linea)}
  @media(max-width:760px){#cuerpo{flex-direction:column}#lateral{width:auto;height:44%}}
</style>
<div id="app">
  <header>
    <h1>__TITULO__<small>__SUBTITULO__</small></h1>
    <div id="reloj"></div>
    <div class="crece"></div>
    <label>Ver <select id="variable"></select></label>
    <label><input type="checkbox" id="verLimites" checked> Provincias</label>
    <button id="tema" title="Alternar claro/oscuro">Tema</button>
  </header>
  <div id="barra">
    <button id="d-" title="Un día atrás (Shift+←)">◀◀ día</button>
    <button id="h-" title="Una hora atrás (←)">◀ hora</button>
    <input type="range" id="linea" min="0" value="0">
    <button id="h+" title="Una hora adelante (→)">hora ▶</button>
    <button id="d+" title="Un día adelante (Shift+→)">día ▶▶</button>
    <button id="ahora" title="Volver a la hora actual">Ahora</button>
    __BOTON_INSTANTE__
  </div>
  <div id="cuerpo">
    <div id="lateral">
      <div id="leyenda"></div>
      <div id="tablaCab"></div>
      <div id="tabla"></div>
    </div>
    <div id="mapa"></div>
  </div>
</div>
<script src="https://unpkg.com/leaflet@1.9.4/dist/leaflet.js"></script>
<script>
const D = __DATOS__;
const {horas, nucleos, variables, extras, lugares, fuente, instante, limites, lineas} = D;

// ---- tiempo -------------------------------------------------------------
// Regla del proyecto: nunca la hora local del sistema. La rejilla es UTC y el
// horario español se calcula con la zona IANA explícita, no con la del equipo.
const fmtES = new Intl.DateTimeFormat('es-ES', {timeZone:'Europe/Madrid',
  weekday:'short', day:'numeric', month:'short', hour:'2-digit', minute:'2-digit'});
const fmtUTC = new Intl.DateTimeFormat('es-ES', {timeZone:'UTC',
  weekday:'short', day:'numeric', month:'short', hour:'2-digit', minute:'2-digit'});
const ms = horas.map(h => Date.parse(h + 'Z'));
// paso de la rejilla en horas: Open-Meteo da 1 h, meteoblue 3 h
const PASO = ms.length > 1 ? Math.round((ms[1] - ms[0]) / 36e5) : 1;
const SALTO_DIA = Math.max(1, Math.round(24 / PASO));

function indiceMasCercano(t){
  let mejor = 0, dm = Infinity;
  ms.forEach((v,i) => {const d = Math.abs(v-t); if(d<dm){dm=d;mejor=i}});
  return mejor;
}

// ---- estado -------------------------------------------------------------
let iHora = indiceMasCercano(Date.now());
let clave = 'cloud_cover';

// ---- mapa ---------------------------------------------------------------
// declaración, no const: se usa más arriba que su posición en el fichero
function css(k){ return getComputedStyle(document.documentElement).getPropertyValue(k).trim(); }

const mapa = L.map('mapa', {preferCanvas:true});   // canvas: ~1000 marcas fluidas

// Panes con z-index explícito: sin ellos el orden lo decide el orden de
// inserción, y al repintar los contornos tras cambiar de tema tapaban las marcas.
//
// PERO: un lienzo de canvas por encima se traga TODOS los eventos de ratón —
// solo el de más arriba los recibe, y Leaflet hace el test de impacto dentro de
// ese lienzo. Con un lienzo por estrato, el de arriba impedía clicar los núcleos.
// De ahí que todo lo clicable comparta UN único lienzo (el orden de dibujo lo da
// el orden de inserción) y que el de los contornos, que es decorativo, se marque
// transparente al ratón.
function lienzo(nombre, z, clicable){
  const pane = mapa.createPane(nombre);
  pane.style.zIndex = z;
  if (!clicable) pane.style.pointerEvents = 'none';
  return L.canvas({pane: nombre});
}
const rLimites = lienzo('pLimites', 410, false);  // contornos, decorativos
const rDatos   = lienzo('pDatos',   420, true);   // núcleos, visuales, destacados
let teselas = null;
function baseOscura(){
  const t = document.documentElement.dataset.tema;
  if (t === 'oscuro') return true;
  if (t === 'claro') return false;
  return matchMedia('(prefers-color-scheme: dark)').matches;
}
function ponerTeselas(){
  if (teselas) mapa.removeLayer(teselas);
  // Basemap gris: deja que el dato tenga el color, no el fondo. Esri Canvas y no
  // Carto porque basemaps.cartocdn.com pasó a servir «API KEY REQUIRED» en cada
  // tesela (visto el 2026-11-15). Ojo: Esri ordena {z}/{y}/{x}, no {z}/{x}/{y}.
  const cual = baseOscura() ? 'World_Dark_Gray_Base' : 'World_Light_Gray_Base';
  teselas = L.tileLayer(
    `https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/${cual}/MapServer/tile/{z}/{y}/{x}`,
    {maxZoom:19, maxNativeZoom:16,
     attribution:'&copy; Esri, HERE, Garmin, &copy; OpenStreetMap · pronóstico: ' + fuente}).addTo(mapa);
  teselas.bringToBack();
}
ponerTeselas();
// Encuadre por los contornos de provincia cuando los hay: los núcleos solos
// dejan fuera las esquinas deshabitadas y el mapa queda descentrado.
const encuadre = L.latLngBounds(nucleos.map(n => [n.lat, n.lon]));
(limites || []).forEach(p => encuadre.extend(L.geoJSON(p.geom).getBounds()));
(lineas || []).forEach(l => [...l.puntos, ...(l.atras || [])]
  .forEach(pt => encuadre.extend(pt)));
mapa.fitBounds(encuadre, {padding:[24,24]});

// Límites provinciales: son referencia geográfica, no dato, así que van DEBAJO
// de las marcas y en tinta neutra — el color del mapa lo tiene que llevar la
// variable meteorológica, no el mapa base.
const capaLimites = L.layerGroup().addTo(mapa);
function pintarLimites(){
  capaLimites.clearLayers();
  const ps = limites || [];
  // Doble trazo: halo ancho del color de la superficie debajo, línea estrecha y
  // oscura encima. Un trazo simple se pierde entre las carreteras y los límites
  // que ya trae la tesela.
  //
  // En DOS pasadas, todos los halos antes que todas las líneas: dibujando cada
  // provincia entera por turnos, el halo de la siguiente borra la línea de la
  // anterior en los bordes que comparten, y las divisiones INTERNAS —justo las
  // que interesan— quedan más flojas que el perímetro del conjunto.
  // `interactive` va en las OPCIONES de la capa, no dentro de `style`: Leaflet
  // registra el objetivo interactivo al crearla y `setStyle` ya no lo deshace.
  // Dentro de style se ignoraba en silencio y los polígonos, con relleno, se
  // comían el clic en toda la superficie de la provincia.
  ps.forEach(p => L.geoJSON(p.geom, {renderer: rLimites, interactive: false, style:{
    color: css('--superficie'), weight: 9, opacity: .85,
    fill: true, fillColor: css('--tinta'), fillOpacity: .05,
  }}).addTo(capaLimites));
  ps.forEach(p => L.geoJSON(p.geom, {renderer: rLimites, interactive: false, style:{
    color: css('--tinta2'), weight: 4, opacity: 1, fill: false,
  }}).addTo(capaLimites));
  ps.forEach(p => {
    // etiqueta en el centro del contorno, sin caja, para no competir con las marcas
    const c = L.geoJSON(p.geom).getBounds().getCenter();
    L.marker(c, {interactive:false, icon: L.divIcon({className:'etiq-prov',
      html:`<span>${p.nombre}</span>`, iconSize:[120,18], iconAnchor:[60,9]})})
      .addTo(capaLimites);
  });
}
pintarLimites();

// Visuales trazadas: geodésicas calculadas en Python, aquí solo se pintan.
// Doble trazo otra vez, para que se lean sobre las marcas sin taparlas.
const capaLineas = L.layerGroup().addTo(mapa);
function pintarLineas(){ (lineas || []).forEach(L_ => {
  // tramo a la espalda: mismo color pero fino y translúcido, porque no es
  // línea de visión al Sol sino prolongación geométrica
  if (L_.atras && L_.atras.length){
    L.polyline(L_.atras, {renderer:rDatos, color:css('--superficie'),
      weight:5, opacity:.6, interactive:false}).addTo(capaLineas);
    L.polyline(L_.atras, {renderer:rDatos, color:css('--marca'),
      weight:2, opacity:.5, dashArray:'4,5'}).addTo(capaLineas)
      .bindPopup(`<b>${L_.etiqueta}</b><br><span class="sec">tramo opuesto ·
        ${L_.km_atras} km a ${((L_.azimut+180)%360).toFixed(1)}°<br>
        a la espalda del observador, no es visual al Sol</span>`);
  }
  L.polyline(L_.puntos, {renderer:rDatos, color:css('--superficie'),
    weight:7, opacity:.8, interactive:false}).addTo(capaLineas);
  L.polyline(L_.puntos, {renderer:rDatos, color:css('--marca'),
    weight:3, opacity:1, dashArray:'10,6'}).addTo(capaLineas)
    .bindPopup(`<b>${L_.etiqueta}</b><br><span class="sec">azimut ${L_.azimut}° ·
      ${L_.km} km<br>desde ${L_.origen[0].toFixed(6)}, ${L_.origen[1].toFixed(6)}</span>`);
  // origen: rombo hueco, para no confundirlo con un núcleo de población
  L.circleMarker(L_.origen, {renderer:rDatos, radius:7, weight:3,
    color:css('--marca'), fillColor:css('--superficie'), fillOpacity:1})
    .addTo(capaLineas)
    .bindTooltip(`origen · ${L_.etiqueta}`, {direction:'top', offset:[0,-6]});
  // rótulo fijo: con dos visuales del mismo color y trazo, el hover no basta
  // para saber cuál es cuál
  L.marker(L_.origen, {interactive:false, icon:L.divIcon({className:'etiq-linea',
    html:`<span>${L_.etiqueta}</span>`, iconSize:[200,14], iconAnchor:[100,-10]})})
    .addTo(capaLineas);
  L_.ticks.forEach(t => {
    L.circleMarker(t.punto, {renderer:rDatos, radius:2.5, weight:0,
      fillColor:css('--marca'), fillOpacity:1, interactive:false}).addTo(capaLineas);
    L.marker(t.punto, {interactive:false, icon:L.divIcon({className:'etiq-km',
      html:`<span>${t.km}</span>`, iconSize:[34,14], iconAnchor:[-4,16]})})
      .addTo(capaLineas);
  });
}); }

const capa = L.layerGroup().addTo(mapa);
// Los destacados van en su propia capa, añadida después, para que ningún pueblo
// vecino los tape entre las ~1000 marcas.
const capaTop = L.layerGroup().addTo(mapa);
const marcas = nucleos.map(n => {
  const m = L.circleMarker([n.lat, n.lon], {
    renderer: rDatos,
    radius: lugares[n.place][1] + (n.destacado ? 4 : 0),
    weight: n.destacado ? 3 : 1.5, fillOpacity:.95,
  });
  m.on('click', () => m.bindPopup(popup(n)).openPopup());
  m.on('mouseover', () => m.bindTooltip(
    `<b>${n.nombre}</b> · ${etiqueta(clave)}: ${texto(n, clave)}`,
    {direction:'top', offset:[0,-4]}).openTooltip());
  return m;
});

// Orden de dibujo dentro del lienzo: primero los ~1000 núcleos, encima las
// visuales, y por último los destacados, que no los debe tapar nada.
marcas.forEach((m, i) => { if (!nucleos[i].destacado) capa.addLayer(m); });
pintarLineas();
marcas.forEach((m, i) => {
  const n = nucleos[i];
  if (!n.destacado) return;
  capaTop.addLayer(m);
  // rótulo fijo: el sentido de destacarlos es localizarlos sin ir a buscarlos
  L.marker([n.lat, n.lon], {interactive:false, icon: L.divIcon({
    className:'etiq-dest', html:`<span>${n.nombre}</span>`,
    iconSize:[160,16], iconAnchor:[-10,8]})}).addTo(capaTop);
});

// ---- escala de color ----------------------------------------------------
// Secuencial de un solo tono. Oscuro = peor para observar SIEMPRE: en las
// variables donde más es mejor (visibilidad) la rampa va invertida.
function color(v, k){
  if (v === null || v === undefined) return css('--nulo');
  const [,, cortes, invertir] = variables[k];
  let paso = cortes.filter(c => v >= c).length;      // 0..4
  if (invertir) paso = cortes.length - paso;
  return css('--s' + (paso + 1));
}
const etiqueta = k => (variables[k] || extras[k])[0];
const unidad   = k => (variables[k] || extras[k])[1];
function valor(n, k){ const s = n.serie[k]; return s ? s[iHora] : null; }
function texto(n, k){
  const v = valor(n, k);
  return v === null || v === undefined ? '—' : `${v} ${unidad(k)}`;
}

function popup(n){
  const filas = [...Object.keys(variables), ...Object.keys(extras)]
    .map(k => `<tr><td>${etiqueta(k)}</td><td><b>${texto(n,k)}</b></td></tr>`).join('');
  const cielo = n.cielo ? `<div class="sec">${n.cielo[iHora]||''}</div>` : '';
  return `<b>${n.nombre}</b><br><span class="sec">${lugares[n.place][0].replace(/e?s$/,'')}
    · ${n.provincia}${n.elevacion!=null?' · '+Math.round(n.elevacion)+' m':''}</span>
    ${cielo}<table>${filas}</table>
    <small>${n.lat.toFixed(4)}, ${n.lon.toFixed(4)} ·
    <a href="https://www.google.com/maps?q=${n.lat},${n.lon}" target="_blank">Google Maps</a> ·
    <a href="https://www.meteoblue.com/en/weather/week/${n.lat}N${n.lon}E" target="_blank">meteoblue</a></small>`;
}

// ---- pintar -------------------------------------------------------------
function pintar(){
  const t = ms[iHora];
  // pasado y pronóstico conviven en la misma línea de tiempo: hay que decir cuál
  // se está mirando, porque el pasado es análisis del modelo, no observación.
  const cuando = t < Date.now() ? 'análisis (pasado)' : 'pronóstico';
  document.getElementById('reloj').innerHTML =
    `${fmtUTC.format(t)} UTC<small>${fmtES.format(t)} en España · ${cuando}</small>`;
  document.getElementById('linea').value = iHora;
  document.getElementById('h-').disabled = iHora === 0;
  document.getElementById('d-').disabled = iHora === 0;
  document.getElementById('h+').disabled = iHora === ms.length-1;
  document.getElementById('d+').disabled = iHora === ms.length-1;

  // «sin dato» no puede distinguirse solo por color: lleva además relleno
  // translúcido y anillo discontinuo.
  nucleos.forEach((n,i) => {
    const v = valor(n, clave), hay = v !== null && v !== undefined;
    marcas[i].setStyle({
      fillColor: color(v, clave),
      color: n.destacado ? css('--marca') : css('--anillo'),
      fillOpacity: hay ? .95 : .3, dashArray: hay ? null : '2,2',
    });
  });

  // leyenda: los cortes de la variable activa
  const [nom, uni, cortes, inv] = variables[clave];
  const tramos = [];
  for (let p = 0; p <= cortes.length; p++){
    const desde = p === 0 ? 0 : cortes[p-1];
    const hasta = p === cortes.length ? null : cortes[p];
    tramos.push([desde, hasta, css('--s' + ((inv ? cortes.length - p : p) + 1))]);
  }
  document.getElementById('leyenda').innerHTML =
    `<div class="t">${nom} (${uni}) — más oscuro, peor para observar</div>` +
    tramos.map(([a,b,c]) =>
      `<div class="fila"><i class="pt" style="background:${c}"></i>${
        b === null ? `≥ ${a}` : `${a} – ${b}`} ${uni}</div>`).join('') +
    `<div class="fila"><i class="pt" style="background:${css('--nulo')};opacity:.45;
       border-style:dashed"></i>sin dato</div>`
    + (nucleos.some(n => n.destacado)
       ? `<div class="fila"><i class="pt" style="background:transparent;
            border:2.5px solid ${css('--marca')};box-shadow:none"></i>destacado</div>` : '');

  // tabla: los mejores para la variable activa (es también la vista tabular)
  const orden = nucleos.map((n,i) => ({n, i, v: valor(n, clave)}))
    .filter(x => x.v !== null && x.v !== undefined)
    .sort((a,b) => variables[clave][3] ? b.v - a.v : a.v - b.v);
  const TOPE = 300;
  document.getElementById('tablaCab').textContent =
    `${orden.length} de ${nucleos.length} núcleos con dato · mejores primero`
    + (orden.length > TOPE ? ` · se listan los ${TOPE} primeros` : '');
  const tabla = document.getElementById('tabla');
  tabla.innerHTML = '';
  const frag = document.createDocumentFragment();
  orden.slice(0, TOPE).forEach(({n, i, v}) => {
    const d = document.createElement('div');
    d.className = 'fila-t';
    d.innerHTML = `<i class="pt" style="background:${color(v, clave)}"></i>
      <div><b>${n.nombre}</b><div class="sub">${n.provincia}</div></div>
      <span class="v">${v} ${unidad(clave)}</span>`;
    d.onclick = () => { mapa.setView([n.lat, n.lon], 11); marcas[i].fire('click'); };
    frag.appendChild(d);
  });
  tabla.appendChild(frag);
}

// ---- controles ----------------------------------------------------------
const linea = document.getElementById('linea');
linea.max = ms.length - 1;
linea.oninput = () => { iHora = +linea.value; pintar(); };
const mover = d => () => { iHora = Math.min(ms.length-1, Math.max(0, iHora + d)); pintar(); };
document.getElementById('h-').onclick = mover(-1);
document.getElementById('h+').onclick = mover(+1);
document.getElementById('d-').onclick = mover(-SALTO_DIA);
document.getElementById('d+').onclick = mover(+SALTO_DIA);
document.getElementById('ahora').onclick = () => { iHora = indiceMasCercano(Date.now()); pintar(); };
if (instante){
  const b = document.getElementById('instante');
  if (b) b.onclick = () => { iHora = indiceMasCercano(instante * 1000); pintar(); };
}
addEventListener('keydown', e => {
  if (e.key === 'ArrowRight') mover(e.shiftKey ? +SALTO_DIA : +1)();
  if (e.key === 'ArrowLeft')  mover(e.shiftKey ? -SALTO_DIA : -1)();
});

const sel = document.getElementById('variable');
Object.entries(variables).forEach(([k, v]) => {
  const o = document.createElement('option');
  o.value = k; o.textContent = v[0];
  sel.appendChild(o);
});
sel.value = clave;
sel.onchange = () => { clave = sel.value; pintar(); };

const verLim = document.getElementById('verLimites');
verLim.onchange = () => verLim.checked ? capaLimites.addTo(mapa) : mapa.removeLayer(capaLimites);

// Los contornos se repintan al cambiar de tema porque su color sale de las
// variables CSS, que acaban de cambiar de valor.
document.getElementById('tema').onclick = () => {
  const r = document.documentElement;
  r.dataset.tema = baseOscura() ? 'claro' : 'oscuro';
  ponerTeselas(); pintarLimites(); pintar();
};
matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => {
  if (!document.documentElement.dataset.tema){ ponerTeselas(); pintarLimites(); pintar(); }
});

pintar();
</script>
"""


def construir_html(nucleos, horas, titulo, subtitulo, fuente, instante,
                   limites=(), lineas=()):
    datos = {
        "horas": horas,
        "fuente": fuente,
        "instante": instante,
        "limites": list(limites),
        "lineas": list(lineas),
        "variables": {k: list(v) for k, v in VARIABLES.items()},
        "extras": {k: list(v) for k, v in EXTRAS.items()},
        "lugares": {k: list(v) for k, v in LUGARES.items()},
        "nucleos": nucleos,
    }
    boton = (
        '<button id="instante" title="Saltar al instante marcado">Eclipse</button>'
        if instante else ""
    )
    return (
        HTML.replace("__TITULO__", titulo)
        .replace("__SUBTITULO__", subtitulo)
        .replace("__BOTON_INSTANTE__", boton)
        .replace("__DATOS__", json.dumps(datos, ensure_ascii=False, separators=(",", ":")))
    )


def main():
    ap = argparse.ArgumentParser(
        description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter
    )
    # Repetible en vez de separada por comas: los nombres OSM llevan coma dentro
    # ("Provincia de Teruel, España") y partir por comas obliga a reensamblar.
    ap.add_argument("--provincia", action="append", metavar="NOMBRE",
                    help="nombre OSM de una provincia; repetible. Por defecto, las "
                         "cuatro: Zaragoza, Teruel, Soria y Guadalajara")
    ap.add_argument("--lugares", default="city,town,village",
                    help="tipos place de OSM: " + ",".join(LUGARES) + " (def. city,town,village)")
    ap.add_argument("--dias", type=int, default=3, help="días de pronóstico hacia delante, 1-16 (def. 3)")
    ap.add_argument("--pasados", type=int, default=0,
                    help="días ya transcurridos a incluir, 0-92 (def. 0). Solo con "
                         "--fuente openmeteo, y son análisis del modelo, no observaciones")
    ap.add_argument("--fuente", choices=("openmeteo", "meteoblue"), default="openmeteo")
    ap.add_argument("--modelo", default="", help="modelo de Open-Meteo (def. best_match)")
    ap.add_argument("--destacar", action="append", default=[], metavar="NOMBRES",
                    help="núcleos a resaltar con pin mayor y anillo naranja; "
                         "separados por comas y/o repitiendo la opción. Tolera "
                         "tildes y artículos: «Segura de Baños» encuentra "
                         "«Segura de los Baños»")
    ap.add_argument("--linea", action="append", default=[], metavar="SPEC",
                    help="traza una geodésica: LAT,LON,AZIMUT,KM[,etiqueta]. "
                         "Repetible. P.ej. 40.840632N,1.190836W,284.5,100")
    ap.add_argument("--atras", type=float, default=0.0, metavar="KM",
                    help="prolonga cada --linea estos km en sentido contrario al "
                         "azimut (def. 0). Se dibuja más tenue: a la espalda del "
                         "observador no hay línea de visión")
    ap.add_argument("--instante", type=int, default=1786559511,
                    help="epoch UTC destacado con un botón (def. máximo del eclipse); 0 lo quita")
    ap.add_argument("--pausa", type=float, default=1.5,
                    help="segundos entre peticiones a meteoblue (def. 1.5)")
    ap.add_argument("--salida", default="mapa", help="directorio de salida (def. mapa/)")
    ap.add_argument("--sin-cache", action="store_true",
                    help="no reutilizar la lista de núcleos cacheada de Overpass")
    ap.add_argument("--rehacer", metavar="GEOJSON",
                    help="regenerar solo el HTML desde un .geojson ya descargado, "
                         "sin volver a pedir nada a la red. Para ajustar la "
                         "presentación sin repetir los minutos de descarga")
    a = ap.parse_args()

    if a.rehacer:
        return rehacer_html(Path(a.rehacer))

    provincias = a.provincia or PROVINCIAS_DEF
    tipos =[t.strip().lower() for t in a.lugares.split(",") if t.strip()]
    malos = [t for t in tipos if t not in LUGARES]
    if malos:
        raise SystemExit(f"Tipo de lugar desconocido: {', '.join(malos)}. "
                         f"Válidos: {', '.join(LUGARES)}")
    if not 1 <= a.dias <= 16:
        raise SystemExit("--dias tiene que estar entre 1 y 16")
    if not 0 <= a.pasados <= 92:
        raise SystemExit("--pasados tiene que estar entre 0 y 92")

    cache = None if a.sin_cache else Path(a.salida) / ".cache"
    nucleos, limites = pedir_nucleos(provincias, tipos, cache)
    if not nucleos:
        raise SystemExit("Sin núcleos: revisa los nombres de provincia o los tipos de lugar.")
    lineas = [parsear_linea(x, a.atras) for x in a.linea]
    destacar = [x.strip() for grupo in a.destacar for x in grupo.split(",") if x.strip()]
    if destacar:
        sin_hallar = marcar_destacados(nucleos, destacar)
        if sin_hallar:
            # avisar alto: un destacado que no aparece se confunde con «ahí no hay
            # pueblo», y es justo el punto que el usuario quería mirar
            print(f"\n  AVISO: no se encontraron en OSM: {', '.join(sin_hallar)}."
                  f"\n  Puede que estén como hamlet (prueba --lugares city,town,"
                  f"village,hamlet) o fuera de las provincias pedidas.\n",
                  file=sys.stderr)

    print(f"\n{len(nucleos)} núcleos en total. Pidiendo pronóstico a {a.fuente}…",
          file=sys.stderr)

    if a.fuente == "openmeteo":
        horas = pronostico_openmeteo(nucleos, a.dias, a.pasados, a.modelo)
        fuente_txt = "Open-Meteo (" + (a.modelo or "best_match") + ")"
        if a.pasados:
            fuente_txt += f", {a.pasados} día(s) pasados = análisis del modelo"
    else:
        if a.pasados:
            raise SystemExit(
                "--pasados solo funciona con --fuente openmeteo: las páginas de "
                "meteoblue solo publican pronóstico, no días ya transcurridos."
            )
        if len(nucleos) > 40:
            print(f"\nOJO: {len(nucleos)} localidades × {a.dias} días = "
                  f"{len(nucleos)*a.dias} peticiones a meteoblue. Cloudflare va a "
                  f"cortar mucho antes. Filtra con --lugares city o --provincia.\n",
                  file=sys.stderr)
        horas = pronostico_meteoblue(nucleos, a.dias, a.pausa)
        fuente_txt = "meteoblue (scraping, paso 3 h)"

    if not horas:
        raise SystemExit("No se obtuvo ninguna serie horaria.")

    titulo = " · ".join(p.split(",")[0].replace("Provincia de ", "") for p in provincias)
    sub = (f"{len(nucleos)} núcleos · {len(horas)} pasos desde {horas[0]} UTC · {fuente_txt}")

    out = Path(a.salida)
    out.mkdir(parents=True, exist_ok=True)
    base = out / f"tiempo-{slug(titulo)}"
    base.with_suffix(".geojson").write_text(
        json.dumps(
            {
                "type": "FeatureCollection",
                "horas": horas,
                "fuente": fuente_txt,
                "titulo": titulo,
                "subtitulo": sub,
                "instante": a.instante or 0,
                "limites": limites,
                "lineas": lineas,
                "features": [
                    {
                        "type": "Feature",
                        "geometry": {"type": "Point", "coordinates": [n["lon"], n["lat"]]},
                        "properties": {k: v for k, v in n.items() if k not in ("lat", "lon")},
                    }
                    for n in nucleos
                ],
            },
            ensure_ascii=False,
        ),
        encoding="utf-8",
    )
    base.with_suffix(".html").write_text(
        construir_html(nucleos, horas, titulo, sub, fuente_txt, a.instante or 0,
                       limites, lineas),
        encoding="utf-8",
    )
    kb = base.with_suffix(".html").stat().st_size // 1024
    print(f"\n{base}.geojson"
          f"\n{base}.html   ← ábrelo en el navegador ({kb} KB)", file=sys.stderr)


def rehacer_html(ruta):
    """Reconstruye el .html a partir del .geojson hermano, sin tocar la red."""
    if not ruta.exists():
        raise SystemExit(f"No existe {ruta}")
    gj = json.loads(ruta.read_text(encoding="utf-8"))
    nucleos = []
    for f in gj["features"]:
        lon, lat = f["geometry"]["coordinates"]
        nucleos.append({**f["properties"], "lat": lat, "lon": lon})
    salida = ruta.with_suffix(".html")
    salida.write_text(
        construir_html(
            nucleos, gj["horas"], gj.get("titulo", ruta.stem),
            gj.get("subtitulo", ""), gj.get("fuente", ""),
            gj.get("instante", 0), gj.get("limites", []), gj.get("lineas", []),
        ),
        encoding="utf-8",
    )
    print(f"{salida}   ← regenerado ({salida.stat().st_size // 1024} KB, "
          f"{len(nucleos)} núcleos, sin red)", file=sys.stderr)


if __name__ == "__main__":
    main()
