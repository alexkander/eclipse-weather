#!/usr/bin/env python3
"""Mide el disco solar en un RAW y deduce la densidad del filtro.

Uso:
    ./tools/medir-filtro.py photos/DSC*.ARW
    ./tools/medir-filtro.py --lat 41.3328 --lon -2.1583 photos/*.ARW

Para cada toma imprime el nivel al que quedó el disco solar en el RAW (fracción de
saturación) y, a partir de la hora UTC y las coordenadas, cuántos pasos de atenuación
total había. Restando la extinción atmosférica modelada sale la densidad del filtro.

Todo en UTC. La hora se toma del EXIF y se le aplica --desfase (por defecto 3 h, que es
lo que el reloj de este cuerpo iba adelantado el 2026-08-11); verifícalo antes de fiarte.

Requiere: dcraw_emu, raw-identify, numpy.
"""
import argparse, datetime as dt, math, re, subprocess, sys
import numpy as np

# Luminancia del disco solar fuera de la atmósfera: 127 klx / 6.77e-5 sr
L_TOA = 127000.0 / (math.pi * math.radians(0.266) ** 2)
K_SAT = 120.0                       # ISO 12232: L_sat = 120*N^2/(ISO*t)
WB = np.array([2656/1024.0, 1.0, 1664/1024.0])   # luz de día de este cuerpo


def leer_raw(ruta):
    """PPM 16 bits a media resolución: lineal, sin balance ni auto-brillo."""
    p = subprocess.run(['dcraw_emu', '-4', '-h', '-o', '0', '-r', '1', '1', '1', '1',
                        '-W', '-Z', '-', ruta], capture_output=True)
    b = p.stdout
    if not b.startswith(b'P6'):
        return None
    pos, campos = 0, []
    while len(campos) < 4:
        fin = b.index(b'\n', pos)
        campos += b[pos:fin].split()
        pos = fin + 1
    w, h = int(campos[1]), int(campos[2])
    return (np.frombuffer(b[pos:pos+w*h*3*2], dtype='>u2')
            .reshape(h, w, 3).astype(np.float32) / 65535.0)


def exif(ruta):
    t = subprocess.run(['raw-identify', '-v', ruta], capture_output=True, text=True).stdout
    d = {}
    for pat, key in [(r'ISO speed:\s*([\d.]+)', 'iso'),
                     (r'Shutter:\s*1/([\d.]+)', 'sh_inv'),
                     (r'Shutter:\s*([\d.]+) sec', 'sh_sec'),
                     (r'Aperture:\s*f/([\d.]+)', 'f'),
                     (r'CurFocal: ([\d.]+) mm', 'focal')]:
        m = re.search(pat, t, re.M)
        if m:
            d[key] = float(m.group(1))
    m = re.search(r'^Timestamp: (.+)$', t, re.M)
    if m:
        d['ts'] = dt.datetime.strptime(m.group(1).strip(), '%a %b %d %H:%M:%S %Y')
    d['t'] = 1.0/d['sh_inv'] if 'sh_inv' in d else d.get('sh_sec')
    return d


def altura_sol(ep, lat, lon):
    """Altura aparente del Sol en grados (NOAA + refracción de Saemundsson)."""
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
    return (float('inf') if h <= -0.5 else
            1.0/(math.sin(math.radians(h)) + 0.50572*(h + 6.07995)**-1.6364))


def px_disco(focal_mm):
    """Píxeles que debería ocupar el disco solar, a media resolución.

    El Sol mide 0.533°, así que en el sensor da focal*tan(0.533°) mm de diámetro;
    con el paso de 4.5 um del a7R III (9.0 um a media resolución) sale
    ~620 px a 600 mm.  La máscara del >50% cubre ~el 80% del círculo.
    No depende del recorte APS-C: el paso del píxel es el mismo.
    """
    diam_px = focal_mm * math.tan(math.radians(0.533)) / 0.009
    return 0.8 * math.pi/4 * diam_px**2


def main():
    ap = argparse.ArgumentParser(description=__doc__,
                                 formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('raw', nargs='+')
    ap.add_argument('--lat', type=float, default=40.840632, help='punto A por defecto')
    ap.add_argument('--lon', type=float, default=-1.190836)
    ap.add_argument('--desfase', type=float, default=3.0,
                    help='horas que el reloj de la cámara va adelantado sobre UTC')
    ap.add_argument('--k', type=float, default=0.30,
                    help='coeficiente de extinción, mag/masa de aire')
    a = ap.parse_args()

    print(f"{'archivo':<16}{'UTC':<9}{'alt':>6}{'X':>6}{'ISO':>7}{'obt':>9}{'f':>5}"
          f"{'disco':>8}{'estado':>11}{'total':>8}{'filtro':>8}")
    for ruta in a.raw:
        d = exif(ruta)
        img = leer_raw(ruta)
        if img is None or not d.get('t'):
            print(f"{ruta.split('/')[-1][:15]:<16}  no se pudo leer")
            continue
        lum = img.max(axis=2)
        mx = float(lum.max())
        m = lum >= 0.5*mx
        npx = int(m.sum())
        # se exige al menos 1/5 del area teorica del disco a esa focal: menos
        # significa que lo que brilla no es el Sol, o que esta cortado por el borde
        esperado = px_disco(d.get('focal') or 600.0)
        hay = npx > 0.2*esperado
        estado = ('SATURADO' if (lum >= 0.995).sum() else
                  'ok' if npx > 0.6*esperado else
                  'parcial' if hay else 'sin disco')
        ep = d['ts'].replace(tzinfo=dt.timezone.utc).timestamp() - a.desfase*3600
        h = altura_sol(ep, a.lat, a.lon)
        X = masa_aire(h)
        rgb = np.array([img[:, :, i][m].mean() for i in range(3)]) * WB if hay else None
        u = dt.datetime.fromtimestamp(ep, dt.timezone.utc).strftime('%H:%M:%S')
        col = f"{ruta.split('/')[-1][:15]:<16}{u:<9}{h:>5.1f}°{X:>6.2f}" \
              f"{d.get('iso',0):>7.0f}{('1/'+str(round(1/d['t']))) if d['t']<1 else str(d['t']):>9}" \
              f"{d.get('f',0):>5.1f}{mx:>8.4f}{estado:>11}"
        if hay and estado != 'SATURADO':
            Y = float(0.2126*rgb[0] + 0.7152*rgb[1] + 0.0722*rgb[2])
            L = K_SAT*d['f']**2*Y/(d['iso']*d['t'])
            total = math.log2(L_TOA/L)
            filtro = total - 1.3288*a.k*X
            print(col + f"{total:>8.2f}{filtro:>8.2f}")
        else:
            print(col + f"{'-':>8}{'-':>8}")

    print(f"\n'total'  = atenuación filtro + atmósfera + nube, en pasos"
          f"\n'filtro' = total menos la extinción modelada con k={a.k} mag/masa de aire."
          f"\n           Es una COTA SUPERIOR: cualquier nube se le suma."
          f"\nMedido el 2026-08-12 con el SVBONY SV229: 23.1 pasos (ND ~6.9).")


if __name__ == '__main__':
    main()
