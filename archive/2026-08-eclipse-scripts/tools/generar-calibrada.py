#!/usr/bin/env python3
"""Genera docs/calibrada/*.html — versiones corregidas del plan de totalidad.

Emite tres documentos por cada focal (600 mm y 200 mm):
    plan-totalidad-{F}mm.html
    secuencia-totalidad-{F}mm.html
    presets-mr-{F}mm.html

Qué corrige respecto a los originales de docs/:

  1. El filtro solar mide ~23,1 pasos, no los ~16,6 de un ND 5. Toda la
     parcialidad estaba ~6 pasos subexpuesta.
  2. Punto de fotografía definitivo, con C2/C3 de Xavier Jubier: la totalidad
     dura 103 s, no 95.
  3. La corona se calcula por vía fotométrica absoluta, no con la fórmula de
     Espenak: el filtro no interviene ahí y su incertidumbre no debe entrar.
  4. Límite de arrastre explícito, que es lo que acota el extremo largo.

Los originales de docs/ NO se tocan.

Uso:  ./tools/generar-calibrada.py [--nd 23.1] [--k 0.30]
"""
import argparse, datetime as dt, math, os

RAIZ = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SALIDA = os.path.join(RAIZ, 'docs', 'calibrada')

# ── el evento, en el punto definitivo ────────────────────────────────────────
LAT, LON = 41.32791, -2.14077
C2_UTC = dt.datetime(2026, 8, 12, 18, 29, 43, tzinfo=dt.timezone.utc)
C3_UTC = dt.datetime(2026, 8, 12, 18, 31, 26, tzinfo=dt.timezone.utc)
DUR = (C3_UTC - C2_UTC).total_seconds()
MAX_UTC = C2_UTC + (C3_UTC - C2_UTC)/2
MADRID = dt.timezone(dt.timedelta(hours=2))     # CEST el 12-ago-2026

# ── fotometría ───────────────────────────────────────────────────────────────
L_TOA = 1.88e9          # cd/m2, disco solar medio fuera de la atmósfera
K_SAT = 120.0           # ISO 12232: L_sat = 120*N^2/(ISO*t)
OBJ = 0.50              # nivel objetivo en el RAW
PASO_PX = 0.0045        # mm
FF = (7952, 5304)       # fotograma completo del a7R III
APSC = (5168, 3448)     # recorte APS-C: misma matriz, menos área leída

# Ancla empírica de la parcialidad: barrido de calibración del 2026-08-12
# 10:35-10:38 UTC, Sol a 56° (masa de aire 1,20), f/6.3, ISO 4039 real.
# Media de las cuatro tomas de 1/500 y 1/250 — las de señal alta y obturación
# fiable: Y/(ISO·s) = 0,03226 con 0,7 % de dispersión.  A 56° la extinción
# vale solo 0,48 pasos, así que el ancla casi no depende del modelo de cielo.
# Descartadas las de 1/8000: tres tomas idénticas dieron 0,0450 / 0,0394 /
# 0,0377, o sea 0,25 pasos de dispersión.  A la velocidad tope el obturador
# de este cuerpo no es fiable para fotometría.
ANCLA_St, ANCLA_N, ANCLA_X, ANCLA_NIVEL = 15.50, 6.3, 1.20, 0.50

# Brillo de cada estructura como fracción del disco solar medio.
# Anclado en la corona interna = 1.0e-6, único valor que valida: con él este
# modelo reproduce a Sol alto la cifra clásica (ISO 800, f/6.3, 1/500).
FRAC = {'diamante': 1.0, 'cromosfera': 1.6e-5, 'protuberancias': 8.0e-6,
        'corona_int': 1.0e-6, 'corona_15': 2.0e-7, 'corona_med': 6.0e-8,
        'corona_3': 1.2e-8, 'corona_ext': 4.0e-9}

# Obturaciones REALES del cuerpo, leídas con `gphoto2 --get-config shutterspeed`
# el 2026-08-12.  Ojo con la notación: por debajo de 1 s y hasta 1/3 la cámara NO
# usa decimales ni medios — 0,4 s es '4/10' y 0,5 s es '5/10'; '0.4' y '1/2' no
# existen.  Se descartan 1/10000 y más rápidas: el obturador mecánico llega a 1/8000.
OBTS_CAM = [
    (0.000125, '1/8000'), (0.00015625, '1/6400'), (0.0002, '1/5000'), (0.00025, '1/4000'), (0.0003125, '1/3200'), (0.0004, '1/2500'),
    (0.0005, '1/2000'), (0.000625, '1/1600'), (0.0008, '1/1250'), (0.001, '1/1000'), (0.00125, '1/800'), (0.0015625, '1/640'),
    (0.002, '1/500'), (0.0025, '1/400'), (0.003125, '1/320'), (0.004, '1/250'), (0.005, '1/200'), (0.00625, '1/160'),
    (0.008, '1/125'), (0.01, '1/100'), (0.0125, '1/80'), (0.0166667, '1/60'), (0.02, '1/50'), (0.025, '1/40'),
    (0.0333333, '1/30'), (0.04, '1/25'), (0.05, '1/20'), (0.0666667, '1/15'), (0.0769231, '1/13'), (0.1, '1/10'),
    (0.125, '1/8'), (0.166667, '1/6'), (0.2, '1/5'), (0.25, '1/4'), (0.333333, '1/3'), (0.4, '4/10'),
    (0.5, '5/10'), (0.6, '6/10'), (0.8, '8/10'), (1, '1'), (1.3, '13/10'), (1.6, '16/10'),
    (2, '2'), (2.5, '25/10'), (3.2, '32/10'), (4, '4'), (5, '5'), (6, '6'),
    (8, '8'), (10, '10'), (13, '13'), (15, '15'), (20, '20'), (25, '25'),
    (30, '30'),
]
OBTS = [s for s, _ in OBTS_CAM]
CADENA_OBT = {s: c for s, c in OBTS_CAM}
ISOS = [100,125,160,200,250,320,400,500,640,800,1000,1250,1600,2000,2500,3200,
        4000,5000,6400,8000,10000,12800,16000,20000,25600,32000]

# focal -> (apertura de trabajo, modo de sensor)
#
# El de 300 mm existe por el BÚFER, no por el encuadre: en APS-C el RAW baja de
# 42 a 18 MP, así que caben más del doble de fotogramas y la tarjeta se vacía
# antes.  A 300 mm recortado el encuadre queda incluso más amplio que a 600 mm
# en fotograma completo, así que no se pierde corona.
#
# A 600 y 200 mm se usa la apertura máxima real del lente.  A 300 mm se usa
# f/6.3 a propósito: la máxima a esa focal está entre f/5.6 y f/6 según el
# ejemplar, y pedir una que el lente no dé haría que el cuerpo la recortara en
# silencio (trampa 10).  f/6.3 es la máxima a 600 mm, así que a 300 es un cierre
# y está garantizada.  Cuesta ~0,3 pasos y compra determinismo.
PERFILES = {600: (6.3, 'ff'), 300: (6.3, 'apsc'), 200: (5.6, 'ff')}


# ── posición solar (NOAA) ────────────────────────────────────────────────────
def altura_sol(ep, lat=LAT, lon=LON):
    jd = ep/86400.0 + 2440587.5
    T = (jd - 2451545.0)/36525.0
    L0 = (280.46646 + T*(36000.76983 + T*0.0003032)) % 360
    M = 357.52911 + T*(35999.05029 - 0.0001537*T)
    Mr = math.radians(M)
    C = (math.sin(Mr)*(1.914602 - T*(0.004817 + 0.000014*T))
         + math.sin(2*Mr)*(0.019993 - 0.000101*T) + math.sin(3*Mr)*0.000289)
    om = 125.04 - 1934.136*T
    lam = L0 + C - 0.00569 - 0.00478*math.sin(math.radians(om))
    e0 = 23 + (26 + (21.448 - T*(46.815 + T*(0.00059 - T*0.001813)))/60)/60
    e = e0 + 0.00256*math.cos(math.radians(om))
    dec = math.asin(math.sin(math.radians(e))*math.sin(math.radians(lam)))
    y = math.tan(math.radians(e/2))**2
    L0r, eo = math.radians(L0), 0.016708634 - T*(0.000042037 + 0.0000001267*T)
    et = 4*math.degrees(y*math.sin(2*L0r) - 2*eo*math.sin(Mr)
                        + 4*eo*y*math.sin(Mr)*math.cos(2*L0r)
                        - 0.5*y*y*math.sin(4*L0r) - 1.25*eo*eo*math.sin(2*Mr))
    ha = math.radians(((ep % 86400)/60.0 + et + 4*lon)/4.0 - 180.0)
    latr = math.radians(lat)
    cz = min(1.0, max(-1.0, math.sin(latr)*math.sin(dec)
                      + math.cos(latr)*math.cos(dec)*math.cos(ha)))
    h = 90.0 - math.degrees(math.acos(cz))
    return h + (1.02/math.tan(math.radians(h + 10.3/(h + 5.11)))/60.0 if h > -1 else 0)


def masa_aire(h):
    return (99.0 if h <= -0.5 else
            1.0/(math.sin(math.radians(h)) + 0.50572*(h + 6.07995)**-1.6364))


# ── utilidades de exposición ─────────────────────────────────────────────────
def nom(t):
    if t >= 1: return f"{t:g}".replace('.', ',') + '&nbsp;s'
    if t > 0.3: return f"{t:.1f}".replace('.', ',') + '&nbsp;s'
    return f'1/{round(1/t)}'


def num(v, dec=1):
    """Decimales con coma, que es lo que usa el resto del texto."""
    return f'{v:.{dec}f}'.replace('.', ',')


def cerca(v, opciones):
    return min(opciones, key=lambda x: abs(math.log2(x/v)))


class Perfil:
    """Todo lo que depende de la focal."""

    def __init__(self, focal, N, k_ext, nd, modo='ff'):
        self.focal, self.N, self.k, self.nd = focal, N, k_ext, nd
        self.modo = modo                       # 'ff' o 'apsc'
        self.crop = (modo == 'apsc')
        self.sensor = APSC if self.crop else FF
        self.otro_sensor = FF if self.crop else APSC
        self.nom_sensor = 'APS-C' if self.crop else 'fotograma completo'
        self.nom_otro = 'fotograma completo' if self.crop else 'APS-C'
        self.mpx = self.sensor[0]*self.sensor[1]/1e6
        # el disco NO depende del recorte: mismo paso de píxel
        self.diam_px = focal*math.tan(math.radians(0.533))/PASO_PX
        self.fov_h = 2*math.degrees(math.atan(self.sensor[0]*PASO_PX/2/focal))
        self.fov_v = 2*math.degrees(math.atan(self.sensor[1]*PASO_PX/2/focal))
        self.radios_v = self.fov_v/2/0.266
        self.radios_h = self.fov_h/2/0.266
        # el mismo encuadre en el otro modo de sensor, para poder compararlos
        self.radios_v_otro = math.degrees(
            math.atan(self.otro_sensor[1]*PASO_PX/2/focal))/0.266
        # el Sol recorre 15"/s; 2 px de arrastre es el límite práctico
        self.arrastre = 2*(0.533/self.diam_px*3600)/15.0
        self.h_tot = altura_sol(MAX_UTC.timestamp())
        self.ext_tot = self.ext(masa_aire(self.h_tot))
        self._calcular()

    def ext(self, X):
        return 1.3288*self.k*X

    def St_totalidad(self, frac):
        """ISO*s sin filtro. Vía absoluta: el filtro no interviene."""
        L = L_TOA*frac/2**self.ext_tot
        return K_SAT*self.N**2/(L/OBJ)

    def St_parcial(self, h):
        """ISO*s con filtro. Anclado en la toma medida."""
        d = 1.3288*self.k*(masa_aire(h) - ANCLA_X)
        return ANCLA_St*(OBJ/ANCLA_NIVEL)*(self.N/ANCLA_N)**2*2**d

    def _calcular(self):
        # parcialidad: obturación fija a 1/125, el ISO sube según baja el Sol
        self.rampa = []
        for off, etq in ((-3600, '−60 min'), (-2400, '−40 min'), (-1800, '−30 min'),
                         (-1200, '−20 min'), (-600, '−10 min'), (-300, '−5 min'),
                         (-60, '−60 s')):
            ep = C2_UTC.timestamp() + off
            h = altura_sol(ep)
            S = cerca(self.St_parcial(h)/(1/125), ISOS)
            u = dt.datetime.fromtimestamp(ep, MADRID)
            self.rampa.append({'etq': etq, 'hora': u.strftime('%H:%M'),
                               'alt': h, 'iso': S, 'obt': 1/125})

        # ráfagas: ISO fijo 1600, la obturación sale de la fotometría
        self.iso_rafaga = 1600
        self.t_diamante = 1/8000
        self.t_crom = cerca(self.St_totalidad(FRAC['cromosfera'])/1600, OBTS)
        self.t_prom = cerca(self.St_totalidad(FRAC['protuberancias'])/1600, OBTS)
        self.satura_diam = math.log2(1600*self.t_diamante
                                     / self.St_totalidad(FRAC['diamante']))

        # posición 2 · bracket de corona. El ISO lo fija el extremo LARGO:
        # es el único que puede arrastrar, y cada paso de ISO de más es ruido
        # en los nueve fotogramas.
        St_i = self.St_totalidad(FRAC['corona_int'])
        St_e = self.St_totalidad(FRAC['corona_ext'])
        self.rango_corona = math.log2(St_e/St_i)
        centro = math.sqrt(St_i*St_e)
        self.iso_corona = next((x for x in ISOS
                                if centro*2**4/x <= self.arrastre), ISOS[-1])
        self.t_corona = cerca(centro/self.iso_corona, OBTS)
        self.t_corona_corto = cerca(self.t_corona/2**4, OBTS)
        self.t_corona_largo = cerca(self.t_corona*2**4, OBTS)

        # posición 3 · corona externa a parámetros mínimos. Se centra JUSTO en
        # el límite de arrastre: los dos fotogramas cortos salen limpios, el
        # central va al límite y los dos largos arrastran. Se mantiene a
        # propósito — es un intento, no una promesa.
        self.iso_ext = 25600
        self.t_ext = max(x for x in OBTS if x <= self.arrastre)
        self.t_ext_corto = cerca(self.t_ext/4, OBTS)
        self.t_ext_largo = cerca(self.t_ext*4, OBTS)
        self.px_arrastre_largo = self.t_ext_largo/self.arrastre*2


# ── secuencia de 103 s ───────────────────────────────────────────────────────
def construir_secuencia(p, con_m3=False):
    """Pasos de la totalidad. C2 cae 3 s dentro del paso del diamante."""
    s = [
        {'dur':50,'dial':'M2','kind':'amber','t':'Creciente fino final',
         'sub':f'ráfagas cortas · ISO {p.rampa[-1]["iso"]} · 1/125 · CON FILTRO'},
        {'dur':7,'dial':'⚠','kind':'filter','t':'QUITA EL FILTRO','sub':'y gira el dial a M'},
        {'dur':8,'dial':'M','kind':'shoot','t':'Diamante + perlas C2',
         'sub':f'mantén pulsado · {nom(p.t_diamante)}'},
        {'dur':3,'dial':'→1','kind':'turn','t':'Gira a la 1','sub':''},
        {'dur':7,'dial':'1','kind':'shoot','t':'Cromosfera + protuberancias',
         'sub':f'ráfaga · {nom(p.t_prom)}'},
        {'dur':3,'dial':'→2','kind':'turn','t':'Gira a la 2','sub':''},
        {'dur':22,'dial':'2','kind':'shoot','t':'Corona · series HDR',
         'sub':'pulsa y suelta · 6 veces'},
        {'dur':3,'dial':'→3','kind':'turn','t':'Gira a la 3','sub':''},
        {'dur':12,'dial':'3','kind':'shoot','t':'Corona externa',
         'sub':f'3 series · centro {nom(p.t_ext)} · no toques el trípode'},
    ]
    if con_m3:
        s += [{'dur':4,'dial':'→M3','kind':'turn','t':'Gira a M3',
               'sub':'puede no responder con el búfer lleno'},
              {'dur':8,'dial':'M3','kind':'shoot','t':'Luz cenicienta',
               'sub':'2 series · vive en la TARJETA'}]
    s += [
        {'dur':3,'dial':'→2','kind':'turn','t':'Vuelve a la 2','sub':''},
        ({'dur':10,'dial':'2','kind':'shoot','t':'Corona · 3 series — el seguro',
          'sub':'recortado para pagar M3'} if con_m3 else
         {'dur':22,'dial':'2','kind':'shoot','t':'Corona · 6 series — el seguro',
          'sub':'repetición de seguridad'}),
        {'dur':4,'dial':'👁','kind':'look','t':'Mira el eclipse',
         'sub':'aparta la vista de la cámara'},
        {'dur':3,'dial':'→1','kind':'turn','t':'Gira a la 1','sub':''},
        {'dur':7,'dial':'1','kind':'shoot','t':'Cromosfera C3',
         'sub':f'ráfaga · {nom(p.t_prom)}'},
        {'dur':3,'dial':'→M','kind':'turn','t':'Gira a M','sub':''},
        {'dur':9,'dial':'M','kind':'shoot','t':'Perlas C3 + diamante',
         'sub':'ráfaga atravesando C3'},
        {'dur':12,'dial':'⚠','kind':'filter','t':'PON EL FILTRO',
         'sub':'el Sol está reapareciendo'},
    ]
    t = 0
    for x in s:
        x['at'] = t; t += x['dur']
    return s, t


# ── CSS ──────────────────────────────────────────────────────────────────────
TOKENS = """
  :root{
    --ground:#F2F3F6; --surface:#FFFFFF; --surface-2:#E9EBF1;
    --ink:#12161F; --ink-2:#3D4557; --muted:#6B7288; --line:#CDD2DE;
    --corona:#2B4A7A; --corona-soft:#DDE4F1;
    --amber:#9A6410; --amber-soft:#F6E6C8;
    --magenta:#A81E48; --magenta-soft:#F8DCE4;
    --shadow:0 1px 2px rgba(18,22,31,.06),0 8px 24px rgba(18,22,31,.05);
  }
  @media (prefers-color-scheme:dark){
    :root:not([data-theme="light"]){
      --ground:#080B11; --surface:#111621; --surface-2:#19202D;
      --ink:#E7EAF2; --ink-2:#B3BBCC; --muted:#7F8799; --line:#252D3C;
      --corona:#9DB8E8; --corona-soft:#18243A;
      --amber:#E3A44A; --amber-soft:#2A2010;
      --magenta:#EC6B8F; --magenta-soft:#2E1420;
      --shadow:0 1px 2px rgba(0,0,0,.4),0 10px 30px rgba(0,0,0,.35);
    }
  }
  :root[data-theme="dark"]{
    --ground:#080B11; --surface:#111621; --surface-2:#19202D;
    --ink:#E7EAF2; --ink-2:#B3BBCC; --muted:#7F8799; --line:#252D3C;
    --corona:#9DB8E8; --corona-soft:#18243A;
    --amber:#E3A44A; --amber-soft:#2A2010;
    --magenta:#EC6B8F; --magenta-soft:#2E1420;
    --shadow:0 1px 2px rgba(0,0,0,.4),0 10px 30px rgba(0,0,0,.35);
  }
"""

BASE = TOKENS + """
  *{box-sizing:border-box}
  body{background:var(--ground);color:var(--ink);margin:0;
    font:400 17px/1.65 Georgia,"Iowan Old Style","Times New Roman",serif;
    -webkit-text-size-adjust:100%}
  .wrap{max-width:1100px;margin:0 auto;padding:clamp(28px,5vw,60px) clamp(18px,4vw,40px) 90px}
  .sans{font-family:system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}
  .mono{font-family:ui-monospace,"SF Mono","Cascadia Mono",Menlo,Consolas,monospace;
    font-variant-numeric:tabular-nums}
  .eyebrow{font-family:system-ui,sans-serif;font-size:11px;font-weight:650;
    letter-spacing:.16em;text-transform:uppercase;color:var(--muted);margin:0 0 14px}
  h1{font-family:system-ui,sans-serif;font-size:clamp(29px,5vw,47px);font-weight:700;
    letter-spacing:-.025em;line-height:1.06;margin:0 0 16px;text-wrap:balance}
  h2{font-family:system-ui,sans-serif;font-size:clamp(20px,2.6vw,26px);font-weight:680;
    letter-spacing:-.018em;line-height:1.2;margin:0 0 6px;text-wrap:balance}
  h3{font-family:system-ui,sans-serif;font-size:15px;font-weight:660;margin:0 0 8px;color:var(--ink)}
  p{margin:0 0 15px;max-width:66ch;color:var(--ink-2)}
  .lede{font-size:19px;color:var(--ink-2);max-width:62ch}
  strong{color:var(--ink);font-weight:700}
  section{margin-top:clamp(40px,5.5vw,68px)}
  .sec-head{border-top:1px solid var(--line);padding-top:20px;margin-bottom:24px}
  code{font-family:ui-monospace,Menlo,Consolas,monospace;font-size:.88em;
    background:var(--surface-2);padding:1px 5px;border-radius:2px;color:var(--ink)}
  ul,ol{margin:0 0 15px;padding-left:21px;max-width:66ch;color:var(--ink-2)}
  li{margin-bottom:7px} li::marker{color:var(--muted)}
  .facts{display:grid;grid-template-columns:repeat(auto-fit,minmax(148px,1fr));gap:1px;
    background:var(--line);border:1px solid var(--line);border-radius:3px;
    overflow:hidden;margin:30px 0 0}
  .fact{background:var(--surface);padding:15px 17px}
  .fact dt{font-family:system-ui,sans-serif;font-size:10.5px;font-weight:650;
    letter-spacing:.13em;text-transform:uppercase;color:var(--muted);margin:0 0 6px}
  .fact dd{margin:0;font-size:20px;font-weight:600;letter-spacing:-.01em;
    font-family:ui-monospace,Menlo,Consolas,monospace;font-variant-numeric:tabular-nums;color:var(--ink)}
  .fact dd small{font-size:12px;color:var(--muted);font-weight:400;letter-spacing:0}
  .note{background:var(--surface);border:1px solid var(--line);
    border-left:3px solid var(--amber);border-radius:3px;padding:15px 18px;margin:18px 0}
  .note.danger{border-left-color:var(--magenta)}
  .note.key{border-left-color:var(--corona)}
  .note p:last-child{margin-bottom:0}
  .tbl-scroll{overflow-x:auto;border:1px solid var(--line);border-radius:3px;background:var(--surface)}
  table{border-collapse:collapse;width:100%;
    font-family:ui-monospace,Menlo,Consolas,monospace;font-variant-numeric:tabular-nums;font-size:12.5px}
  thead th{position:sticky;top:0;background:var(--surface-2);color:var(--ink);font-weight:700;
    text-align:left;padding:9px 11px;border-bottom:2px solid var(--line);white-space:nowrap;font-size:11.5px}
  tbody th{text-align:left;font-weight:600;padding:8px 11px;white-space:nowrap;color:var(--ink);
    border-bottom:1px solid var(--line);background:var(--surface)}
  tbody td{padding:8px 11px;border-bottom:1px solid var(--line);color:var(--ink-2);white-space:nowrap}
  tr.hot th{border-left:3px solid var(--magenta)}
  tr.hot th,tr.hot td{background:var(--magenta-soft);color:var(--ink);font-weight:600}
  .banner{background:var(--corona-soft);border:1px solid var(--corona);border-radius:4px;
    padding:16px 19px;margin:26px 0 0}
  .banner h3{color:var(--corona);margin-bottom:6px}
  .banner p{color:var(--ink-2);margin-bottom:0;max-width:none}
  .switch{display:inline-block;font-family:system-ui,sans-serif;font-size:13px;
    border:1px solid var(--line);border-radius:99px;padding:5px 14px;margin:0 6px 0 0;
    color:var(--ink-2);text-decoration:none;background:var(--surface)}
  .switch.on{background:var(--corona);color:var(--ground);border-color:var(--corona);font-weight:650}
  footer{margin-top:66px;border-top:1px solid var(--line);padding-top:18px;
    font-family:system-ui,sans-serif;font-size:13px;color:var(--muted)}
"""


def etiqueta(f):
    N, modo = PERFILES[f]
    return f"{f} mm · f/{N} · {'APS-C' if modo == 'apsc' else 'FF'}"


def cabecera(p, doc):
    """Barra para saltar entre las tres variantes."""
    trozos = []
    for f in PERFILES:
        if f == p.focal:
            trozos.append(f'<span class="switch on">{etiqueta(f)}</span>')
        else:
            trozos.append(f'<a class="switch" href="{doc}-{f}mm.html">{etiqueta(f)}</a>')
    return ('<div style="margin:0 0 22px">\n  '
            + '\n  '.join(trozos) + '\n</div>')


def nota_sin_crop(p):
        return f"""<div class="note">
        <h3>Recorte APS-C en <code>Off</code> — y por qué NO afecta a la exposición</h3>
        <p><strong>Todos los valores de ISO y obturación de este documento valen igual con recorte
        o sin él.</strong> La iluminancia en el plano focal depende del número f y de nada más, y el
        recorte APS-C no es un <em>binning</em>: lee una región menor del mismo sensor con el mismo
        paso de píxel. El límite de arrastre tampoco cambia. Lo único que cambia es el encuadre:
        aquí caben <strong>{num(p.radios_v)} radios solares</strong> en vertical y en APS-C solo
        {num(p.radios_v_otro)}.</p>
      </div>"""

def nota_con_crop(p):
        return f"""<div class="note">
        <h3>Esta variante va con el recorte APS-C <strong>ACTIVADO</strong></h3>
        <p><strong>El motivo es el búfer, no el encuadre.</strong> En APS-C el RAW baja de 42 a
        {p.mpx:.0f}&nbsp;MP, así que caben más del doble de fotogramas antes de que la cámara se
        bloquee y la tarjeta se vacía en menos de la mitad de tiempo. Después de una ráfaga en
        <code>Hi+</code> eso es la diferencia entre poder seguir disparando o no.</p>
        <p>Y no se paga en encuadre: a {p.focal}&nbsp;mm recortado caben
        <strong>{num(p.radios_v)} radios solares</strong> en vertical, <em>más</em> que los
        {num(p.radios_v_otro)} de esta misma focal en fotograma completo… y más que los 4,3 de
        600&nbsp;mm sin recortar. Lo que se paga es resolución sobre el disco.</p>
        <p><strong>La exposición no cambia con el recorte.</strong> La iluminancia en el plano focal
        depende del número f y de nada más; el recorte lee una región menor del mismo sensor con el
        mismo paso de píxel. El límite de arrastre tampoco cambia, por lo mismo.</p>
      </div>"""

AVISO = """<div class="banner">
  <h3>Versión calibrada — sustituye a la de <code>docs/</code></h3>
  <p>Recalculada el 12-ago-2026 con tres correcciones: el filtro solar mide
  <strong>~23,1 pasos</strong> (no los ~16,6 de un ND&nbsp;5, que es lo que suponían
  los números viejos y por lo que la parcialidad salía negra), el punto de fotografía
  es el definitivo, y la totalidad dura <strong>103&nbsp;s</strong> en vez de 95.
  La corona se calcula por vía fotométrica absoluta, no con la fórmula de Espenak.</p>
</div>"""


# ── documento 1 · plan ───────────────────────────────────────────────────────
def doc_plan(p):
    f = p.focal
    filas = "\n".join(
        f'      <tr><th>{r["etq"]}</th><td>{r["hora"]}</td><td>{num(r["alt"])}°</td>'
        f'<td>ISO {r["iso"]}</td><td>1/125</td></tr>' for r in p.rampa)

    estructuras = [
        ('Perlas de Baily · anillo de diamante', FRAC['diamante'], p.iso_rafaga,
         p.t_diamante, f'se satura {abs(p.satura_diam):.0f} pasos — inevitable'),
        ('Cromosfera', FRAC['cromosfera'], p.iso_rafaga, p.t_crom, ''),
        ('Protuberancias', FRAC['protuberancias'], p.iso_rafaga, p.t_prom, ''),
        ('Corona interna · ~1,1 R', FRAC['corona_int'], p.iso_corona,
         p.t_corona_corto, 'primer fotograma del bracket'),
        ('Corona media · ~2 R', FRAC['corona_med'], p.iso_corona, p.t_corona,
         'centro del bracket'),
        ('Corona externa · ~4 R', FRAC['corona_ext'], p.iso_corona,
         p.t_corona_largo, 'último fotograma del bracket'),
    ]
    fest = "\n".join(
        f'      <tr{" class=\'hot\'" if "bracket" in n else ""}><th>{e}</th>'
        f'<td>{num(math.log2(FRAC["diamante"]/fr))}</td>'
        f'<td>ISO {i}</td><td>{nom(t)}</td><td>{n}</td></tr>'
        for e, fr, i, t, n in estructuras)

    return f"""<title>Plan calibrado {f} mm · Totalidad 12-ago-2026</title>
<style>{BASE}</style>
<div class="wrap">
<p class="eyebrow">Eclipse total · 12 agosto 2026 · {LAT}N {abs(LON)}W</p>
<h1>Los {DUR:.0f} segundos · {f} mm</h1>
<p class="lede">Plan de etapas y exposiciones para la totalidad, con la Sony a7R&nbsp;IIIA
y el FE&nbsp;200-600&nbsp;mm a <strong>{f}&nbsp;mm f/{p.N}</strong>.
Horas en <strong>Madrid</strong> (CEST); UTC entre paréntesis.</p>

{cabecera(p, "plan-totalidad")}
{AVISO}

<dl class="facts">
  <div class="fact"><dt>Totalidad</dt><dd>{DUR:.0f} s</dd></div>
  <div class="fact"><dt>C2</dt><dd>{C2_UTC.astimezone(MADRID):%H:%M:%S}<small> Madrid</small></dd></div>
  <div class="fact"><dt>C3</dt><dd>{C3_UTC.astimezone(MADRID):%H:%M:%S}<small> Madrid</small></dd></div>
  <div class="fact"><dt>Altura del Sol</dt><dd>{num(p.h_tot)}°</dd></div>
  <div class="fact"><dt>Extinción</dt><dd>{num(p.ext_tot)}<small> pasos</small></dd></div>
  <div class="fact"><dt>Disco solar</dt><dd>{p.diam_px:.0f}<small> px</small></dd></div>
</dl>

<section>
  <div class="sec-head"><p class="eyebrow">Lo que cambia</p><h2>Por qué estos números y no los de antes</h2></div>
  <div class="note danger">
    <h3>El filtro son ~23,1 pasos, no ~16,6</h3>
    <p>Medido por fotometría sobre los RAW del 11-ago. Un ND&nbsp;5 nominal habría pedido
    <code>ISO 100 · 1/500</code> para la parcialidad; con este filtro esa toma dejó el disco al
    <strong>0,23&nbsp;% de saturación</strong>, es decir negra. Toda la columna de la parcialidad
    sube unos 6 pasos. <strong>La totalidad no se ve afectada</strong>: ahí el filtro está fuera.</p>
  </div>
  <div class="note">
    <h3>El límite de arrastre es lo que acota la corona</h3>
    <p>A {f}&nbsp;mm el disco mide {p.diam_px:.0f}&nbsp;px, o sea {p.diam_px/0.533:.0f}&nbsp;px por grado.
    El Sol se mueve 15&Prime;/s, así que 2&nbsp;px de arrastre son
    <strong>{num(p.arrastre,2)}&nbsp;s</strong>. Ese número, y no el ISO, es lo que decide hasta dónde
    llega el bracket sin seguimiento.</p>
  </div>
</section>

<section>
  <div class="sec-head"><p class="eyebrow">Antes de C2</p><h2>Parcialidad, con filtro</h2></div>
  <p>Obturación fija en <strong>1/125</strong> y el ISO subiendo según baja el Sol. Es más fácil
  de ejecutar que ir cambiando la velocidad, y 1/125 deja margen de sobra contra el arrastre.</p>
  <div class="tbl-scroll"><table>
    <thead><tr><th>momento</th><th>hora Madrid</th><th>altura</th><th>ISO</th><th>obturación</th></tr></thead>
    <tbody>
{filas}
    </tbody>
  </table></div>
  <div class="note">
    <h3>Bracketing ±2 pasos, siempre</h3>
    <p>Lo que queda de incertidumbre ya no es el filtro: es el cielo. El coeficiente de extinción
    puede ir de 0,20 con aire limpio a 0,40 con calima, y a esta altura del Sol eso son
    <strong>±1,2 pasos</strong>. Estos valores son el centro, no el final.</p>
  </div>
</section>

<section>
  <div class="sec-head"><p class="eyebrow">Los {DUR:.0f} segundos</p><h2>Totalidad, sin filtro</h2></div>
  <p>Calculado por vía fotométrica absoluta a partir del brillo de cada estructura relativo al
  disco solar, con {num(p.ext_tot)} pasos de extinción a {num(p.h_tot)}° de altura.</p>
  <div class="tbl-scroll"><table>
    <thead><tr><th>estructura</th><th>pasos bajo la fotosfera</th><th>ISO</th><th>obturación</th><th></th></tr></thead>
    <tbody>
{fest}
    </tbody>
  </table></div>
  <div class="note key">
    <h3>Un solo bracket cubre toda la corona</h3>
    <p>De la corona interna a la externa hay <strong>{num(abs(p.rango_corona))} pasos</strong>, y un
    <code>BRK C 1.0 EV × 9</code> cubre exactamente 8. Con <strong>ISO {p.iso_corona}</strong> y centro en
    <strong>{nom(p.t_corona)}</strong>, la serie va de {nom(p.t_corona_corto)} a {nom(p.t_corona_largo)}
    y <strong>el extremo largo cae dentro del límite de arrastre</strong>
    ({num(p.t_corona_largo,2)}&nbsp;s contra {num(p.arrastre,2)}&nbsp;s).</p>
    <p>El ISO lo fija ese extremo largo, no el centro: es el único fotograma que puede arrastrar,
    y cada paso de ISO de más es ruido en los nueve.</p>
  </div>
  <div class="note">
    <h3>La corona externa se mantiene, a parámetros mínimos</h3>
    <p>La posición <code>3</code> sigue en el plan. Es un intento deliberado: centro
    <strong>{nom(p.t_ext)}</strong> a <strong>ISO {p.iso_ext}</strong>, justo en el límite de arrastre,
    en serie de 5 a 1&nbsp;EV. Los dos fotogramas cortos salen limpios, el central va al límite y los dos
    largos arrastran hasta ~{p.px_arrastre_largo:.0f}&nbsp;px. Puede no salir; por eso está al final
    de la lista de sacrificio y no antes.</p>
  </div>
</section>

<section>
  <div class="sec-head"><p class="eyebrow">Encuadre</p>
  <h2>Qué cabe a {f} mm en {p.nom_sensor}</h2></div>
  <p>El encuadre es de <strong>{num(p.fov_h,2)}° × {num(p.fov_v,2)}°</strong>, o sea
  <strong>{num(p.radios_v)} radios solares en vertical</strong> y {num(p.radios_h)} en horizontal,
  con el disco solar a {p.diam_px:.0f}&nbsp;px y {p.mpx:.0f}&nbsp;MP por fotograma.</p>
  {"<p>La corona interna y media caben con holgura y el disco sale con detalle real. La corona externa se sale por el lado corto: a partir de ~4 radios ya no entra.</p>" if f == 600 else "<p>Entra la corona entera con margen enorme, pero el disco solar mide solo " + f"{p.diam_px:.0f}" + " px, así que de protuberancias y cromosfera no vas a sacar detalle. Es la focal para la extensión, no para el detalle.</p>"}
  {nota_con_crop(p) if p.crop else nota_sin_crop(p)}
</section>

<footer>
  C2 {C2_UTC.astimezone(MADRID):%H:%M:%S} Madrid ({C2_UTC:%H:%M:%S} UTC) ·
  C3 {C3_UTC.astimezone(MADRID):%H:%M:%S} Madrid ({C3_UTC:%H:%M:%S} UTC) ·
  duración {DUR:.0f} s · contactos de Xavier Jubier para {LAT}N {abs(LON)}W.<br>
  Generado por <code>tools/generar-calibrada.py</code>. Filtro medido en ~23,1 pasos;
  extinción con k=0,30 mag/masa de aire. Vuelve a generarlo si la calibración cambia.
</footer>
</div>
"""


# ── documento 2 · secuencia ──────────────────────────────────────────────────
SEQ_CSS = TOKENS + """
  *{box-sizing:border-box}
  body{background:var(--ground);color:var(--ink);margin:0;
    font:400 17px/1.6 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;
    -webkit-text-size-adjust:100%}
  .wrap{max-width:820px;margin:0 auto;padding:clamp(26px,5vw,54px) clamp(16px,4vw,32px) 90px}
  .mono{font-family:ui-monospace,Menlo,Consolas,monospace;font-variant-numeric:tabular-nums}
  .eyebrow{font-size:11px;font-weight:660;letter-spacing:.17em;text-transform:uppercase;
    color:var(--muted);margin:0 0 12px}
  h1{font-size:clamp(30px,6vw,46px);font-weight:730;letter-spacing:-.028em;line-height:1.05;
    margin:0 0 14px;text-wrap:balance}
  h2{font-size:clamp(19px,2.6vw,24px);font-weight:690;letter-spacing:-.018em;margin:0 0 4px}
  h3{font-size:15px;font-weight:665;margin:0 0 7px;color:var(--ink)}
  p{margin:0 0 14px;max-width:62ch;color:var(--ink-2)}
  .lede{font-size:18.5px;max-width:58ch}
  strong{color:var(--ink);font-weight:700}
  code{font-family:ui-monospace,Menlo,Consolas,monospace;font-size:.88em;
    background:var(--surface-2);padding:1px 5px;border-radius:2px;color:var(--ink)}
  section{margin-top:clamp(38px,5vw,58px)}
  .sec-head{border-top:1px solid var(--line);padding-top:18px;margin-bottom:22px}
  .steps{display:flex;flex-direction:column;gap:9px}
  .step{display:grid;grid-template-columns:74px 66px 1fr;gap:14px;align-items:center;
    background:var(--surface);border:1px solid var(--line);border-radius:4px;
    padding:13px 15px;box-shadow:var(--shadow)}
  .t{font-family:ui-monospace,Menlo,monospace;font-size:14px;font-weight:700;
    color:var(--ink);letter-spacing:-.02em;line-height:1.25}
  .t small{display:block;font-size:11px;font-weight:400;color:var(--muted);margin-top:2px}
  .dial{font-family:ui-monospace,Menlo,monospace;font-size:26px;font-weight:750;
    color:var(--ground);background:var(--corona);border-radius:5px;
    text-align:center;padding:9px 4px;line-height:1;letter-spacing:-.03em}
  .act b{display:block;font-size:16px;font-weight:680;color:var(--ink);line-height:1.3}
  .act span{display:block;font-family:ui-monospace,Menlo,monospace;font-size:12.5px;
    color:var(--muted);margin-top:4px;line-height:1.45}
  .step.turn{background:transparent;border-style:dashed;box-shadow:none;padding:8px 15px}
  .step.turn .dial{background:transparent;color:var(--muted);font-size:15px;
    border:1px dashed var(--line);padding:6px 4px}
  .step.turn .act b{font-size:14px;font-weight:600;color:var(--muted)}
  .step.filter{border-color:var(--magenta);border-width:2px;background:var(--magenta-soft)}
  .step.filter .dial{background:var(--magenta)}
  .step.filter .act b{color:var(--magenta);font-size:17px}
  .step.amber{border-left:4px solid var(--amber)}
  .step.amber .dial{background:var(--amber)}
  .step.look{border-color:var(--corona);background:var(--corona-soft)}
  .step.look .dial{background:transparent;color:var(--corona);font-size:22px}
  .note{background:var(--surface);border:1px solid var(--line);border-left:3px solid var(--amber);
    border-radius:3px;padding:14px 17px;margin:16px 0}
  .note.danger{border-left-color:var(--magenta)}
  .note.key{border-left-color:var(--corona)}
  .note p{margin:0 0 10px;font-size:15px} .note p:last-child{margin-bottom:0}
  ol,ul{margin:0;padding-left:20px;max-width:62ch;color:var(--ink-2)}
  li{margin-bottom:7px} li::marker{color:var(--muted)}
  .banner{background:var(--corona-soft);border:1px solid var(--corona);border-radius:4px;
    padding:16px 19px;margin:22px 0}
  .banner h3{color:var(--corona)} .banner p{margin-bottom:0;max-width:none}
  .switch{display:inline-block;font-size:13px;border:1px solid var(--line);border-radius:99px;
    padding:5px 14px;margin:0 6px 0 0;color:var(--ink-2);text-decoration:none;background:var(--surface)}
  .switch.on{background:var(--corona);color:var(--ground);border-color:var(--corona);font-weight:650}
  footer{margin-top:56px;border-top:1px solid var(--line);padding-top:16px;
    font-size:13px;color:var(--muted)}
  @media (max-width:560px){.step{grid-template-columns:62px 54px 1fr;gap:10px;padding:11px}
    .dial{font-size:21px}.act b{font-size:15px}}
"""


def doc_secuencia(p):
    pasos, total = construir_secuencia(p)
    # C2 cae 3 s dentro del paso del diamante, que empieza en t=57
    t_c2 = 60
    filas = []
    for x in pasos:
        rel = x['at'] - t_c2
        etq = f"{rel:+d} s" if rel else "C2"
        dur = f"<small>{x['dur']} s</small>" if x['kind'] != 'turn' else ""
        sub = f"<span>{x['sub']}</span>" if x['sub'] else ""
        filas.append(
            f'    <div class="step {x["kind"]}">\n'
            f'      <span class="t">{etq}{dur}</span>\n'
            f'      <span class="dial">{x["dial"]}</span>\n'
            f'      <span class="act"><b>{x["t"]}</b>{sub}</span>\n'
            f'    </div>')
    return f"""<title>Secuencia calibrada {p.focal} mm · {DUR:.0f} s de totalidad</title>
<style>{SEQ_CSS}</style>
<div class="wrap">
<p class="eyebrow">Eclipse total · 12 agosto 2026 · {LAT}N {abs(LON)}W</p>
<h1>Secuencia · {p.focal} mm</h1>
<p class="lede">Qué posición del dial y qué hacer, segundo a segundo, durante los
<strong>{DUR:.0f}&nbsp;s</strong> de totalidad. Tiempos relativos a <strong>C2</strong>
({C2_UTC.astimezone(MADRID):%H:%M:%S} Madrid).</p>

{cabecera(p, "secuencia-totalidad")}

<div class="banner">
  <h3>Versión calibrada · {DUR:.0f} s, no 95</h3>
  <p>Los contactos son los de Xavier Jubier para el punto definitivo:
  <strong>C2 {C2_UTC.astimezone(MADRID):%H:%M:%S}</strong> y
  <strong>C3 {C3_UTC.astimezone(MADRID):%H:%M:%S}</strong> hora de Madrid.
  Los 8 segundos de más van a los dos bloques de corona, que es donde más rinden.</p>
</div>

<div class="note danger">
  <h3>Sin cable</h3>
  <p>La cámara va <strong>desconectada del ordenador</strong>. Con el USB puesto encola cada
  fotograma esperando al host y se atasca a mitad de la primera ráfaga.</p>
</div>

<section>
  <div class="sec-head"><p class="eyebrow">Ejecución</p><h2>Los {DUR:.0f} segundos</h2></div>
  <div class="steps">
{chr(10).join(filas)}
  </div>
</section>

<section>
  <div class="sec-head"><p class="eyebrow">Si algo se tuerce</p><h2>Qué sacrificar, y en qué orden</h2></div>
  <p>Vas a ir con retraso en algún punto. Tenlo decidido antes, porque improvisar cuesta
  segundos que no tienes.</p>
  <ol>
    <li><strong>M3, la luz cenicienta.</strong> El objetivo menos probable y el primero que se va.</li>
    <li><strong>La posición 3, la corona externa.</strong> Recórtala a 1 serie. Va a parámetros
    mínimos y arrastra en los fotogramas largos: es un intento, no un resultado.</li>
    <li><strong>Series del segundo bloque de la 2.</strong> Baja de 6 a 2 si hace falta.</li>
  </ol>
  <div class="note danger">
    <h3>Lo que no se toca nunca</h3>
    <p><strong>El modo M al principio y al final.</strong> El diamante y las perlas duran uno o dos
    segundos, ocurren en un instante fijo y son irrepetibles. Si llegas tarde a C3,
    <strong>ve directo a M</strong> saltándote la cromosfera.</p>
  </div>
</section>

<footer>
  C2 {C2_UTC.astimezone(MADRID):%H:%M:%S} · C3 {C3_UTC.astimezone(MADRID):%H:%M:%S} hora de Madrid
  ({C2_UTC:%H:%M:%S} / {C3_UTC:%H:%M:%S} UTC) · duración {DUR:.0f} s.<br>
  Generado por <code>tools/generar-calibrada.py</code>.
</footer>
</div>
"""


# ── documento 3 · presets ────────────────────────────────────────────────────
PRESET_CSS = BASE + """
  .common{background:var(--surface);border:1px solid var(--line);border-radius:3px;
    padding:18px 20px;box-shadow:var(--shadow)}
  .common dl{display:grid;grid-template-columns:repeat(auto-fit,minmax(210px,1fr));
    gap:9px 26px;margin:0}
  .common div{display:flex;justify-content:space-between;gap:12px;
    border-bottom:1px dotted var(--line);padding-bottom:5px}
  .common dt{font-family:ui-monospace,Menlo,monospace;font-size:12.5px;color:var(--muted)}
  .common dd{margin:0;font-family:ui-monospace,Menlo,monospace;font-size:12.5px;
    font-weight:650;color:var(--ink);text-align:right}
  .grouplabel{display:flex;align-items:baseline;gap:12px;margin:0 0 14px;flex-wrap:wrap}
  .grouplabel h3{margin:0;font-size:17px}
  .grouplabel em{font-style:normal;font-family:ui-monospace,Menlo,monospace;
    font-size:12.5px;color:var(--muted)}
  .slots{display:grid;grid-template-columns:repeat(auto-fit,minmax(300px,1fr));gap:14px;
    margin-bottom:34px}
  .slot{background:var(--surface);border:1px solid var(--line);border-radius:3px;
    box-shadow:var(--shadow);overflow:hidden;display:flex;flex-direction:column}
  .slot-head{display:flex;align-items:center;gap:13px;padding:13px 16px;
    background:var(--corona-soft);border-bottom:1px solid var(--line)}
  .slot.card .slot-head{background:var(--surface-2)}
  .slot.filter .slot-head{background:var(--amber-soft)}
  .slot.key{border-color:var(--corona);border-width:2px}
  .badge{font-family:ui-monospace,Menlo,monospace;font-size:19px;font-weight:700;
    color:var(--ink);background:var(--surface);border:1.5px solid var(--ink);
    border-radius:3px;min-width:46px;text-align:center;padding:4px 7px;line-height:1.1}
  .slot.key .badge{background:var(--corona);color:var(--surface);border-color:var(--corona)}
  .slot-t{font-family:system-ui,sans-serif;font-weight:665;font-size:15px;color:var(--ink);line-height:1.25}
  .slot-t small{display:block;font-weight:400;font-size:12px;color:var(--muted);margin-top:2px}
  .slot-body{padding:13px 16px 15px}
  .slot-body dl{margin:0;display:grid;gap:6px}
  .slot-body div{display:flex;justify-content:space-between;gap:10px;align-items:baseline}
  .slot-body dt{font-family:ui-monospace,Menlo,monospace;font-size:12px;color:var(--muted)}
  .slot-body dd{margin:0;font-family:ui-monospace,Menlo,monospace;font-size:13px;
    font-weight:650;color:var(--ink);text-align:right}
  .slot-note{margin:11px 0 0;padding-top:10px;border-top:1px dotted var(--line);
    font-size:13.5px;line-height:1.5;color:var(--ink-2)}
  .slot-note.warn{color:var(--magenta)}
"""


def _slot(badge, titulo, sub, filas, nota, clases='', warn=False):
    fs = "\n".join(f'          <div><dt>{k}</dt><dd>{v}</dd></div>' for k, v in filas)
    return f"""    <div class="slot {clases}">
      <div class="slot-head">
        <span class="badge">{badge}</span>
        <span class="slot-t">{titulo}<small>{sub}</small></span>
      </div>
      <div class="slot-body">
        <dl>
{fs}
        </dl>
        <p class="slot-note{' warn' if warn else ''}">{nota}</p>
      </div>
    </div>"""


def doc_presets(p):
    iso_final = p.rampa[-1]['iso']
    return f"""<title>Presets calibrados {p.focal} mm · Eclipse 12-ago-2026</title>
<style>{PRESET_CSS}</style>
<div class="wrap">
<p class="eyebrow">Eclipse total · 12 agosto 2026 · a7R IIIA + FE 200-600</p>
<h1>Los presets · {p.focal} mm</h1>
<p class="lede">Qué guardar en cada posición para ejecutar la totalidad girando un dial
y sin ordenador, a <strong>{p.focal}&nbsp;mm f/{p.N}</strong>.</p>

{cabecera(p, "presets-mr")}
{AVISO}

<div class="note danger">
  <h3><code>M1</code>–<code>M4</code> no sirven durante la totalidad</h3>
  <p>Viven <strong>en la tarjeta</strong>, y la cámara bloquea el acceso a la tarjeta mientras
  vacía el búfer — que durante la totalidad estará lleno casi todo el rato. Las posiciones
  <strong><code>M</code>, <code>1</code>, <code>2</code> y <code>3</code> son memoria interna</strong>
  y responden siempre. Por eso las cuatro etapas van ahí.</p>
</div>

<section>
  <div class="sec-head"><p class="eyebrow">Antes de registrar nada</p>
  <h2>El estado que se graba con cada preset</h2></div>
  <p><strong>MR guarda el estado completo</strong>, no solo lo que cambia entre etapas.
  Déjalo correcto <em>antes</em> de guardar la primera o lo arrastras a todas.</p>
  <div class="common"><dl>
      <div><dt>expprogram</dt><dd>M</dd></div>
      <div><dt>f-number</dt><dd>f/{p.N}</dd></div>
      <div><dt>zoom</dt><dd>{p.focal} mm</dd></div>
      <div><dt>imagequality</dt><dd>RAW</dd></div>
      <div><dt>imagesize</dt><dd>Large</dd></div>
      <div><dt>sensorcrop</dt><dd>{"ON · APS-C" if p.crop else "Off · full frame"}</dd></div>
      <div><dt>focusmode</dt><dd>Manual</dd></div>
      <div><dt>whitebalance</dt><dd>Daylight</dd></div>
      <div><dt>DRO / Auto HDR</dt><dd>Off</dd></div>
      <div><dt>Picture Profile</dt><dd>Off</dd></div>
      <div><dt>Creative Style</dt><dd>Neutral · contraste −3</dd></div>
      <div><dt>exposuremetermode</dt><dd>Multi</dd></div>
      <div><dt>aspectratio</dt><dd>3:2</dd></div>
      <div><dt>Pre-AF</dt><dd>Off</dd></div>
      <div><dt>AF con obturador</dt><dd>Off</dd></div>
      <div><dt>Long Exposure NR</dt><dd>Off</dd></div>
  </dl></div>
  <div class="note">
    <h3>Nada de <code>Auto ISO</code></h3>
    <p>Con el filtro puesto el disco ocupa una fracción mínima de un cuadro negro y la medición
    multizona mide el fondo. En las pruebas del 11-ago el <code>BrightnessValue</code> del EXIF
    salió entre −1,2 y −8,8 sin relación con el brillo real. <strong>Exposición manual siempre.</strong></p>
  </div>
</section>

<section>
  <div class="sec-head"><p class="eyebrow">Las posiciones</p><h2>Qué va en cada una</h2></div>

  <div class="grouplabel"><h3>Durante la totalidad</h3>
    <em>memoria interna · disponibles con el búfer lleno</em></div>
  <div class="slots">
{_slot('M', 'Diamante + perlas de Baily', 'C2 y C3 · lo irrepetible',
       [('capturemode', 'Continuous Hi+'), ('shutterspeed', nom(p.t_diamante)),
        ('iso', str(p.iso_rafaga)), ('f-number', f'f/{p.N}')],
       f'<strong>No es un preset: es el modo manual vivo.</strong> No se guarda con '
       f'<code>MR Memory</code> — basta con dejar estos valores puestos en M. Por eso está '
       f'disponible pase lo que pase. El diamante <strong>satura {abs(p.satura_diam):.0f} pasos</strong> '
       f'y no hay forma de evitarlo a ninguna sensibilidad: se dispara para congelar la forma, '
       f'no para exponerla.', clases='key')}
{_slot('1', 'Cromosfera + protuberancias', 'a la ida y a la vuelta',
       [('capturemode', 'Continuous Hi+'), ('shutterspeed', nom(p.t_prom)),
        ('iso', str(p.iso_rafaga)), ('f-number', f'f/{p.N}')],
       f'Expuesto a las protuberancias, que son lo estructural. La cromosfera sale '
       f'~1 paso pasada, que es lo correcto: es un arco finísimo y lo que interesa es '
       f'que aparezca, no su densidad.', clases='key')}
{_slot('2', 'Corona · serie HDR', 'el preset que más vas a disparar',
       [('capturemode', 'BRK C 1.0 EV × 9'), ('shutterspeed', f'{nom(p.t_corona)} centro'),
        ('iso', str(p.iso_corona)), ('f-number', f'f/{p.N}'),
        ('serie', f'{nom(p.t_corona_corto)} → {nom(p.t_corona_largo)}')],
       f'De la corona interna a la externa hay <strong>{num(abs(p.rango_corona))} pasos</strong> '
       f'y esta serie cubre 8 en una sola pulsación. El extremo largo '
       f'({num(p.t_corona_largo,2)} s) cae <strong>dentro del límite de arrastre</strong> '
       f'({num(p.arrastre,2)} s). El ISO lo fija ese extremo, no el centro.', clases='key')}
{_slot('3', 'Corona externa', 'parámetros mínimos · intento deliberado',
       [('capturemode', 'BRK C 1.0 EV × 5'), ('shutterspeed', f'{nom(p.t_ext)} centro'),
        ('iso', str(p.iso_ext)), ('f-number', f'f/{p.N}'),
        ('serie', f'{nom(p.t_ext_corto)} → {nom(p.t_ext_largo)}')],
       f'Centrado <strong>justo en el límite de arrastre</strong>. Los dos fotogramas cortos '
       f'salen limpios, el central va al límite y los dos largos arrastran hasta '
       f'~{p.px_arrastre_largo:.0f} px. Se mantiene a propósito: puede no salir, pero sin '
       f'intentarlo seguro que no.', clases='key', warn=True)}
  </div>

  <div class="grouplabel"><h3>Antes, después y respaldo</h3>
    <em>en la tarjeta · pueden no abrirse con el búfer lleno</em></div>
  <div class="slots">
{_slot('M2', 'Creciente fino final', 'CON FILTRO',
       [('capturemode', 'Continuous Hi+'), ('shutterspeed', '1/125'),
        ('iso', str(iso_final)), ('f-number', f'f/{p.N}')],
       f'Único preset <strong>con filtro solar puesto</strong>. El ISO es alto porque el filtro '
       f'mide ~23,1 pasos: con los ~16,6 de un ND 5 saldría negro. Si lo recuperas sin filtro, '
       f'quemas el sensor.', clases='card filter', warn=True)}
{_slot('M1', 'Diamante + perlas · copia', 'respaldo de M',
       [('capturemode', 'Continuous Hi+'), ('shutterspeed', nom(p.t_diamante)),
        ('iso', str(p.iso_rafaga)), ('f-number', f'f/{p.N}')],
       'Los mismos valores que <code>M</code>. Si algo altera el modo manual antes del evento, '
       'esta copia te lo devuelve — recupérala <strong>antes</strong> de empezar a disparar.',
       clases='card')}
{_slot('M3', 'Luz cenicienta · disco lunar', 'objetivo opcional',
       [('capturemode', 'BRK C 1.0 EV × 3'), ('shutterspeed', f'{nom(p.t_ext_largo)} centro'),
        ('iso', str(p.iso_ext)), ('f-number', f'f/{p.N}')],
       f'Doblemente improbable: con el Sol a {num(p.h_tot)}° el cielo sigue claro, y es la única '
       f'etapa de la totalidad que vive en la tarjeta. Arrastra de largo. Objetivo de premio.',
       clases='card', warn=True)}
{_slot('M4', 'Serie de corona rápida', 'plan B',
       [('capturemode', 'BRK C 2.0 EV × 5'), ('shutterspeed', f'{nom(p.t_corona)} centro'),
        ('iso', str(p.iso_corona)), ('f-number', f'f/{p.N}')],
       'Mismo rango de 8 EV que la posición 2 pero en 5 fotogramas en vez de 9: la mitad de '
       'tiempo por serie. Si en el ensayo la de 9 resulta lenta, copia estos valores '
       '<strong>a la posición 2</strong> antes del evento.', clases='card')}
  </div>
</section>

<section>
  <div class="sec-head"><p class="eyebrow">Procedimiento</p><h2>Cómo registrarlos</h2></div>
  <ol>
    <li>Deja la cámara con <strong>todo el estado común</strong> de la primera tabla. Una sola vez.</li>
    <li>Ajusta los valores propios del preset: modo de avance, velocidad, ISO y apertura.</li>
    <li><code>MENU → 📷1 → MR Memory</code> → elige la ranura → botón central.</li>
    <li>Repite desde el 2 para el resto.</li>
    <li><strong>Al final, con el dial en <code>M</code></strong>, deja puestos los valores del
    diamante. Esto <em>no</em> se guarda en ninguna ranura.</li>
    <li>Verifica una por una: cambia algo a propósito, gira el dial y comprueba que vuelven.</li>
  </ol>
  <div class="note danger">
    <h3>Verifica que MR recupere el modo de avance</h3>
    <p>El <em>drive mode</em> vive en el dial físico del hombro izquierdo y suele tener la última
    palabra. <strong>Si MR no puede pasar de <code>Hi+</code> a <code>BRK C</code>, este esquema no
    distingue las etapas</strong> y hay que replantearlo. Compruébalo antes de registrar todo.</p>
  </div>
</section>

<footer>
  C2 {C2_UTC.astimezone(MADRID):%H:%M:%S} · C3 {C3_UTC.astimezone(MADRID):%H:%M:%S} hora de Madrid
  ({C2_UTC:%H:%M:%S} / {C3_UTC:%H:%M:%S} UTC) · totalidad {DUR:.0f} s · {LAT}N {abs(LON)}W.<br>
  Exposiciones de la totalidad por vía fotométrica absoluta, con {num(p.ext_tot)} pasos de extinción
  a {num(p.h_tot)}° de altura. Parcialidad anclada en el barrido de calibración del 12-ago.<br>
  Límite de arrastre a {p.focal} mm: {num(p.arrastre,2)} s. Generado por <code>tools/generar-calibrada.py</code>.
</footer>
</div>
"""


def main():
    ap = argparse.ArgumentParser(description=__doc__,
                                 formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('--nd', type=float, default=23.1,
                    help='pasos de atenuación del filtro (medido: 23.1)')
    ap.add_argument('--k', type=float, default=0.30,
                    help='extinción atmosférica, mag/masa de aire')
    a = ap.parse_args()

    os.makedirs(SALIDA, exist_ok=True)
    perfiles = []
    for focal, (N, modo) in PERFILES.items():
        p = Perfil(focal, N, a.k, a.nd, modo)
        for nombre, gen in (('plan-totalidad', doc_plan),
                            ('secuencia-totalidad', doc_secuencia),
                            ('presets-mr', doc_presets)):
            ruta = os.path.join(SALIDA, f'{nombre}-{focal}mm.html')
            with open(ruta, 'w', encoding='utf-8') as fh:
                fh.write(gen(p))
            print(f"  {os.path.relpath(ruta, RAIZ)}")
        print(f"    {focal} mm · f/{N} · disco {p.diam_px:.0f} px · "
              f"arrastre {num(p.arrastre,2)} s · corona ISO {p.iso_corona} "
              f"centro {nom(p.t_corona).replace('&nbsp;',' ')}")
        perfiles.append(p)
    generar_scripts(perfiles)



# ── scripts de registro de presets ───────────────────────────────────────────
# Se generan a partir de scripts/registrar-presets.sh, sustituyendo solo la
# tabla de ranuras: así la maquinaria (verificación de cada ajuste, control del
# búfer, exigencia del dial en M) es la misma que ya está probada, y los valores
# no pueden desincronizarse de los documentos.

# modo de avance -> (índice para --set-config-index, propiedad PTP cruda, etiqueta)
AVANCE = {
    'hi':     (1,  32784, 'Continuous Hi+ Speed'),
    'brk9':   (25, 35089, 'Bracketing C 1.0 Steps 9 Pictures'),
    'brk5':   (24, 34065, 'Bracketing C 1.0 Steps 5 Pictures'),
    'brk3':   (23, 33553, 'Bracketing C 1.0 Steps 3 Pictures'),
    'brk5x2': (27, 34081, 'Bracketing C 2.0 Steps 5 Pictures'),
}


def sh(t):
    """Cadena EXACTA que acepta este cuerpo, sacada de su propia lista.

    No se formatea a mano: por debajo de 1 s la cámara usa '4/10' y '5/10', no
    '0.4' ni '1/2'.  Pedirle una cadena que no está en su lista hace que gphoto2
    descarte el ajuste sin aplicarlo y se quede el valor anterior.
    """
    return CADENA_OBT[cerca(t, OBTS)]


def script_presets(p, base):
    """Devuelve el .sh para esta focal, a partir del script original."""
    import re
    filas = [
        ('M2', f'F2 · creciente fino final — CON FILTRO', 'hi',
         sh(1/125), p.rampa[-1]['iso']),
        ('1',  'T2/T6 · cromosfera + protuberancias', 'hi',
         sh(p.t_prom), p.iso_rafaga),
        ('2',  'T3/T5 · corona · serie HDR', 'brk9',
         sh(p.t_corona), p.iso_corona),
        ('3',  'T4 · corona externa — parámetros mínimos', 'brk5',
         sh(p.t_ext), p.iso_ext),
        ('M3', 'Luz cenicienta · disco lunar', 'brk3', '1', p.iso_ext),
        ('M4', 'Serie de corona rápida (plan B)', 'brk5x2',
         sh(p.t_corona), p.iso_corona),
        ('M1', 'T1/T7 · diamante + perlas de Baily', 'hi',
         sh(p.t_diamante), p.iso_rafaga),
    ]
    tabla = 'PRESETS=(\n' + '\n'.join(
        f'  "{r}|{etq}|{AVANCE[a][0]}|{AVANCE[a][1]}|{AVANCE[a][2]}|{t}|{iso}"'
        for r, etq, a, t, iso in filas) + '\n)'

    s = base
    s = re.sub(r'PRESETS=\(\n(?:.*\n)*?\)', tabla, s, count=1)
    s = re.sub(r'MODO_M_IDX=\d+', f'MODO_M_IDX={AVANCE["hi"][0]}', s, count=1)
    s = re.sub(r'MODO_M_RAW=\d+', f'MODO_M_RAW={AVANCE["hi"][1]}', s, count=1)
    s = re.sub(r'MODO_M_LABEL=".*"', f'MODO_M_LABEL="{AVANCE["hi"][2]}"', s, count=1)
    s = re.sub(r'MODO_M_SHUTTER=".*"', f'MODO_M_SHUTTER="{sh(p.t_diamante)}"', s, count=1)
    s = re.sub(r'MODO_M_ISO=".*"', f'MODO_M_ISO="{p.iso_rafaga}"', s, count=1)

    cab = f'''#!/usr/bin/env bash
#
# registrar-presets-{p.focal}mm.sh — GENERADO por tools/generar-calibrada.py
#
#   NO EDITAR A MANO. Cambia el generador y vuelve a ejecutarlo, o los valores
#   se desincronizarán de docs/calibrada/.
#
# Ranuras de Memory Recall para el eclipse del 12-ago-2026 desde
# {LAT}N {abs(LON)}W, con el FE 200-600 a **{p.focal} mm f/{p.N}**.
#
# De dónde salen los valores:
#   · parcialidad (M2): filtro medido en 23,1 pasos — un ND 5 se queda 6,5 corto
#   · totalidad: fotometría absoluta, el filtro NO interviene
#   · el ISO de la corona lo fija el extremo largo del bracket, que es el único
#     fotograma que puede arrastrar ({num(p.arrastre,2)} s a esta focal)
#
# Comprobar antes: recorte APS-C en Off, y el dial de modo en M.
#'''
    s = re.sub(r'\A#!/usr/bin/env bash\n#\n# registrar-presets\.sh[^\n]*\n#', cab, s, count=1)

    # la apertura depende de la focal: f/6.3 a 600 mm, f/5.6 a 200 mm
    s = s.replace('set_verified f-number           "f/6.3"',
                  f'set_verified f-number           "f/{p.N}"', 1)

    # el zoom no es motorizado: solo se puede recordar, no ajustar
    s = s.replace('       zoom del lente        600 mm',
                  f'       zoom del lente        {p.focal} mm', 1)

    # sensorcrop es de solo lectura por PTP: no se puede forzar desde aquí. Pero
    # MR lo graba dentro de cada ranura, y en APS-C la corona externa no cabe.
    s = s.replace(
        '# sensorcrop se respeta tal como esté: no se exige ningún valor. Pero MR graba\n'
        '# el estado completo, así que el que haya AHORA queda dentro de las 7 ranuras.',
        '# sensorcrop es de solo lectura por PTP: hay que cambiarlo en el menú. Y MR\n'
        '# graba el estado completo, así que el que haya AHORA queda en las 7 ranuras.', 1)
    viejo_crop = (
        "printf '  %sinfo%s   %-18s %s  (se conservará en todas las ranuras)\\n' \\\n"
        '  "$C_DIM" "$C_OFF" "sensorcrop" "$(get sensorcrop)"')
    # el valor correcto depende del perfil: la variante de 300 mm existe
    # precisamente para ir recortada.
    if p.crop:
        _cond = '[[ "$_crop" != "Off" && "$_crop" != "0" ]]'
        _mal = [
            f'  warn "sensorcrop = \'$_crop\' — esta variante NECESITA el recorte APS-C."',
            f'  warn "Sin el, el RAW son 42 MP en vez de {p.mpx:.0f} y el bufer se bloquea antes."',
            '  warn "Activalo en el menu ANTES de guardar las ranuras, o queda mal en las 7:"',
            '  warn "  MENU -> camara1 -> APS-C/Super 35mm -> On"',
        ]
    else:
        _cond = '[[ "$_crop" == "Off" || "$_crop" == "0" ]]'
        _mal = [
            f'  warn "sensorcrop = \'$_crop\' — a {p.focal} mm recortado solo caben '
            f'{num(p.radios_v_otro)} radios"',
            f'  warn "solares en vertical, contra {num(p.radios_v)} sin recortar."',
            '  warn "Ponlo en Off en el menu ANTES de guardar las ranuras, o queda en las 7:"',
            '  warn "  MENU -> camara1 -> APS-C/Super 35mm -> Off"',
        ]
    nuevo_crop = "\n".join([
        '_crop=$(get sensorcrop)',
        f'if {_cond}; then',
        '  ok "$(printf \'%-18s %s\' sensorcrop "$_crop")"',
        'else',
        *_mal,
        '  warn "(la exposicion no cambia con el recorte; lo que cambia es el encuadre)"',
        'fi'])
    s = s.replace(viejo_crop, nuevo_crop, 1)
    return s


def generar_scripts(perfiles):
    base = open(os.path.join(RAIZ, 'scripts', 'registrar-presets.sh'),
                encoding='utf-8').read()
    for p in perfiles:
        ruta = os.path.join(RAIZ, 'scripts', f'registrar-presets-{p.focal}mm.sh')
        with open(ruta, 'w', encoding='utf-8') as fh:
            fh.write(script_presets(p, base))
        os.chmod(ruta, 0o755)
        print(f"  {os.path.relpath(ruta, RAIZ)}")
        rutav = os.path.join(RAIZ, 'scripts', f'verificar-presets-{p.focal}mm.sh')
        with open(rutav, 'w', encoding='utf-8') as fh:
            fh.write(script_verificar(p))
        os.chmod(rutav, 0o755)
        print(f"  {os.path.relpath(rutav, RAIZ)}")



# ── scripts de verificación (solo lectura) ───────────────────────────────────
# Comprueban que lo guardado en cada ranura es lo que toca. NO escriben nada:
# no aparece un solo --set-config, para que no puedan estropear un preset ya
# registrado si se ejecutan por error el día del eclipse.

VERIF_TPL = r'''#!/usr/bin/env bash
#
# verificar-presets-@@FOCAL@@mm.sh — GENERADO por tools/generar-calibrada.py
#
#   NO EDITAR A MANO. Cambia el generador y vuelve a ejecutarlo.
#
# Comprueba que las ranuras de Memory Recall guardadas coinciden con los
# parámetros calculados para @@FOCAL@@ mm f/@@N@@ desde @@LAT@@N @@LON@@W.
#
# SOLO LECTURA: este script no ejecuta ni un --set-config. Si algo no cuadra
# te lo dice, pero no lo toca — corregirlo es volver a registrar la ranura con
# scripts/registrar-presets-@@FOCAL@@mm.sh.
#
# Te va pidiendo que pongas la cámara en cada ranura y lee lo que hay.
#
set -uo pipefail

C_OK=$'\033[32m'; C_WARN=$'\033[33m'; C_ERR=$'\033[31m'
C_HEAD=$'\033[1;36m'; C_DIM=$'\033[2m'; C_OFF=$'\033[0m'

FAILS=0; SLOT_FAILS=0; RESUMEN=()

ok(){   printf '  %sok%s     %s\n' "$C_OK"   "$C_OFF" "$*"; }
warn(){ printf '  %sAVISO%s  %s\n' "$C_WARN" "$C_OFF" "$*"; }
err(){  printf '  %sMAL%s    %s\n' "$C_ERR"  "$C_OFF" "$*"
        FAILS=$((FAILS+1)); SLOT_FAILS=$((SLOT_FAILS+1)); }
head_(){ printf '\n%s══ %s%s\n' "$C_HEAD" "$*" "$C_OFF"; }

get(){ timeout 30 gphoto2 --get-config "$1" 2>/dev/null | grep '^Current' | cut -d' ' -f2-; }

require_tty(){
  if ! { exec 3< /dev/tty; } 2>/dev/null; then
    printf '  %sERROR%s  no hay terminal interactiva: ejecútalo a mano en tu consola.\n' \
      "$C_ERR" "$C_OFF"; exit 1
  fi
  exec 3<&-
}
wait_enter(){
  printf '\n%s>>> %s%s\n    [ENTER] ' "$C_HEAD" "$1" "$C_OFF"
  read -r _ < /dev/tty || { printf 'terminal perdida\n'; exit 1; }
}

# Recién girado el dial, las propiedades salen como 'Unknown value 0000'.
sync_props(){ timeout 45 gphoto2 --wait-event=3s >/dev/null 2>&1; }

# Con el búfer ocupado la cámara devuelve valores que no reflejan la ranura.
check_buffer(){
  local v; v=$(get /main/other/d215)
  if [[ "$v" =~ ^[0-9]+$ ]]; then
    (( v >= 32768 )) && v=$(( v - 32768 ))
    (( v > 0 )) && warn "búfer con $v objetos pendientes — la lectura puede no ser fiable"
  fi
}

# Compara sin tocar nada.
cmp_val(){
  local name="$1" want="$2" got; got=$(get "$name")
  if [[ "$got" == "$want" ]]; then
    ok "$(printf '%-16s %s' "$name" "$got")"
  else
    err "$(printf '%-16s %s   (debería ser: %s)' "$name" "${got:-sin respuesta}" "$want")"
  fi
}

# ranura | etiqueta | modo de avance | obturación | iso
@@PRESETS@@

# Comunes a todas las ranuras: MR graba el estado completo, así que si alguno
# de estos está mal, está mal en las siete.
COMUNES=(
  "f-number|f/@@N@@"
  "imagequality|RAW"
  "imagesize|Large"
  "focusmode|Manual"
  "whitebalance|Daylight"
  "exposuremetermode|Multi"
  "aspectratio|3:2"
  "dro|Off"
)

MODO_M_LABEL="@@MLABEL@@"
MODO_M_SHUTTER="@@MSHUTTER@@"
MODO_M_ISO="@@MISO@@"

# ─────────────────────────────────────────────────────────────────────
require_tty

head_ "CONEXIÓN"
if ! timeout 30 gphoto2 --auto-detect 2>/dev/null | grep -q ILCE; then
  printf '  %sERROR%s  cámara no detectada — ¿USB Connection = PC Remote?\n' "$C_ERR" "$C_OFF"
  exit 1
fi
ok "cámara detectada"
sync_props

cat <<EOF

  Verificación de @@FOCAL@@ mm f/@@N@@ — solo lectura, no se cambia nada.
  Para cada ranura te pido que la cargues en la cámara y compruebo lo que hay.
EOF

verificar_ranura(){
  local slot="$1" label="$2" mlabel="$3" shutter="$4" iso="$5" instruccion="$6"
  SLOT_FAILS=0
  head_ "RANURA $slot — $label"
  wait_enter "$instruccion"
  sync_props
  check_buffer
  cmp_val capturemode  "$mlabel"
  cmp_val shutterspeed "$shutter"
  cmp_val iso          "$iso"
  cmp_val expprogram   "M"
  for c in "${COMUNES[@]}"; do
    IFS='|' read -r n v <<< "$c"
    cmp_val "$n" "$v"
  done
  if (( SLOT_FAILS )); then
    RESUMEN+=("$C_ERR MAL $C_OFF  $slot — $SLOT_FAILS valor(es) incorrecto(s)")
  else
    RESUMEN+=("$C_OK  ok $C_OFF  $slot")
  fi
}

for p in "${PRESETS[@]}"; do
  IFS='|' read -r slot label mlabel shutter iso <<< "$p"
  case "$slot" in
    1|2|3) instr="Gira el dial de modo a la posición  $slot" ;;
    *)     instr="Gira el dial a una posición MR y selecciona  $slot  con la rueda" ;;
  esac
  verificar_ranura "$slot" "$label" "$mlabel" "$shutter" "$iso" "$instr"
done

verificar_ranura "M" "modo manual vivo — respaldo del diamante" \
  "$MODO_M_LABEL" "$MODO_M_SHUTTER" "$MODO_M_ISO" \
  "Gira el dial de modo a  M  (no a una posición numérica)"

head_ "SENSORCROP"
_crop=$(get sensorcrop)
if @@CROPCOND@@; then
  ok "$(printf '%-16s %s' sensorcrop "$_crop")"
else
  err "sensorcrop = '$_crop' — esta variante requiere @@CROPWANT@@"
  warn "@@CROPWHY@@"
  warn "MR lo graba dentro de cada ranura, así que hay que corregirlo y VOLVER A"
  warn "REGISTRARLAS todas:  MENU -> camara1 -> APS-C/Super 35mm -> @@CROPMENU@@"
fi

head_ "RESUMEN"
for r in "${RESUMEN[@]}"; do printf '  %b\n' "$r"; done
echo
if (( FAILS )); then
  printf '  %s%d valor(es) incorrecto(s) en total.%s\n' "$C_ERR" "$FAILS" "$C_OFF"
  printf '  Vuelve a registrar las ranuras marcadas con  scripts/registrar-presets-@@FOCAL@@mm.sh\n\n'
  exit 1
fi
printf '  %sTodas las ranuras coinciden con lo calculado para @@FOCAL@@ mm.%s\n\n' "$C_OK" "$C_OFF"
'''


def script_verificar(p):
    filas = [
        ('M2', 'F2 · creciente fino final — CON FILTRO', 'hi', sh(1/125), p.rampa[-1]['iso']),
        ('1',  'T2/T6 · cromosfera + protuberancias', 'hi', sh(p.t_prom), p.iso_rafaga),
        ('2',  'T3/T5 · corona · serie HDR', 'brk9', sh(p.t_corona), p.iso_corona),
        ('3',  'T4 · corona externa — parámetros mínimos', 'brk5', sh(p.t_ext), p.iso_ext),
        ('M3', 'Luz cenicienta · disco lunar', 'brk3', '1', p.iso_ext),
        ('M4', 'Serie de corona rápida (plan B)', 'brk5x2', sh(p.t_corona), p.iso_corona),
        ('M1', 'T1/T7 · diamante + perlas de Baily', 'hi', sh(p.t_diamante), p.iso_rafaga),
    ]
    tabla = 'PRESETS=(\n' + '\n'.join(
        f'  "{r}|{etq}|{AVANCE[a][2]}|{t}|{iso}"' for r, etq, a, t, iso in filas) + '\n)'
    s = VERIF_TPL
    for k, v in (('@@PRESETS@@', tabla), ('@@FOCAL@@', str(p.focal)), ('@@N@@', str(p.N)),
                 ('@@LAT@@', str(LAT)), ('@@LON@@', str(abs(LON))),
                 ('@@MLABEL@@', AVANCE['hi'][2]), ('@@MSHUTTER@@', sh(p.t_diamante)),
                 ('@@MISO@@', str(p.iso_rafaga)),
                 ('@@CROPCOND@@',
                  '[[ "$_crop" != "Off" && "$_crop" != "0" ]]' if p.crop
                  else '[[ "$_crop" == "Off" || "$_crop" == "0" ]]'),
                 ('@@CROPWANT@@', 'el recorte APS-C ACTIVADO' if p.crop
                  else 'fotograma completo (recorte en Off)'),
                 ('@@CROPMENU@@', 'On' if p.crop else 'Off'),
                 ('@@CROPWHY@@',
                  f'Sin recorte el RAW son 42 MP en vez de {p.mpx:.0f}: el bufer se bloquea antes.'
                  if p.crop else
                  f'Recortado solo caben {num(p.radios_v_otro)} radios solares en vertical, '
                  f'contra {num(p.radios_v)} sin recortar.')):
        s = s.replace(k, v)
    return s

if __name__ == '__main__':
    main()
