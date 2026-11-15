# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Purpose

Este repositorio es el proyecto para **fotografiar el eclipse solar total del
12 de agosto de 2026 desde las cercanías de Teruel, España**, mediante scripts
programados que controlan una cámara Sony por USB desde Linux.

Todavía no hay código de aplicación: el repo contiene solo `photos/` (ignorado por git)
con capturas de prueba.

Todo lo documentado abajo sobre la cámara fue **verificado empíricamente** contra el
hardware real el 2026-08-08, no viene de documentación. Varias de estas conclusiones
contradicen lo que dicen los foros y la propia interfaz de la cámara.

## El evento

Datos para la **ciudad de Teruel** (verificar contra la ubicación exacta de observación,
porque varían por kilómetros):

**Todas las horas en UTC**, que es la referencia que deben usar los scripts. CEST = UTC+2.

| | UTC | CEST (local Teruel) |
|---|---|---|
| Inicio de la parcialidad | ~17:36 | ~19:36 |
| **Totalidad** | **~18:30 → ~18:33** | ~20:30 → ~20:33 |
| Máximo | **18:31:51** | 20:31:51 |
| **Duración de la totalidad** | **~1 min 34 s** | |
| Altura del Sol en el máximo | ~5° sobre el horizonte (3–12° según la zona) | |
| Fin | El Sol **se pone antes de que el eclipse termine**; la parcialidad final no se ve | |

Los segundos exactos de inicio y fin de la totalidad **hay que calcularlos para las
coordenadas definitivas de observación** — varían por kilómetros y las fuentes públicas
dan la ventana redondeada. El único dato preciso confirmado es el máximo: **18:31:51 UTC**.

Consecuencias que condicionan el diseño de los scripts:

- **La totalidad dura ~95 segundos y no hay segunda oportunidad.** Toda la secuencia
  tiene que estar pre-calculada y probada; no hay tiempo de reaccionar ni de corregir.
- **El Sol estará a ~5°**, así que hace falta **horizonte oeste completamente despejado**
  y hay que contar con fuerte extinción atmosférica y bruma.
- El rango dinámico alrededor de la totalidad cambia **muchos pasos en segundos**
  (perlas de Baily, corona, anillo de diamante). Una exposición fija no sirve: hace falta
  bracketing o una rampa de exposición programada.
- Con el 200-600mm hay que decidir **recorte APS-C vs full-frame** antes del evento
  (ver la trampa 11 sobre `sensorcrop`) — a 600mm en APS-C son 900mm equivalentes.

## Relojes y zonas horarias — CRÍTICO

**Regla dura: NUNCA usar la hora local del sistema. Trabajar siempre en UTC.**

La laptop está configurada en `America/Lima` (UTC−5) **a propósito, por motivos de
trabajo del usuario. No cambiar la zona horaria del sistema.** Teruel está en CEST
(UTC+2), o sea **7 horas por delante** de la hora local de la máquina. Usar hora local
en un `cron` o en un cálculo de fases dispararía la secuencia con 7 horas de error.

En la práctica, para todo script:

```bash
date -u +%s                                    # referencia: epoch UTC — nunca `date` a secas
TZ=UTC date -d @1786559511                     # 2026-08-12 18:31:51 UTC = máximo del eclipse
```

Epoch de referencia verificado: **`1786559511`** = máximo del eclipse. Un script puede
programar toda la secuencia como offsets en segundos respecto a ese valor.

- El reloj del sistema **está sincronizado por NTP** (`System clock synchronized: yes`,
  servicio NTP activo), así que `date -u` es fiable. Verificarlo antes del evento con
  `timedatectl`.
- Usar `%s` (epoch) o `TZ=UTC` explícito en cada operación de tiempo. Nada de horas
  locales, ni siquiera para logs o nombres de archivo.

**Trampa ya presente en el repo:** `tools/galeria-fotos.py:383` calcula `cam_orden` con
`dt_cam.timestamp()` sobre un `datetime` **naive**, así que Python lo interpreta en
`America/Lima`. Para ordenar da igual (el desfase es constante, y el comentario lo dice),
pero **ese campo no es un epoch UTC** y no sirve para calcular nada — usar la cadena
`cam` y aplicarle el desfase a mano.

**Desfase real del reloj de la cámara, medido el 2026-08-11:** el EXIF declara huso
`+02:00`, pero además el reloj va **1 h adelantado respecto a la hora del punto**. Por
tanto **UTC real = hora de cámara − 3 h**. Con eso las alturas del Sol calculadas sobre
las 50 tomas de prueba caen en 24,9° → 3,5°, que es justo el tramo de la tarde; sin
corregir salían de madrugada.

**El reloj interno de la cámara tampoco coincide con el del sistema.** Las marcas de
tiempo que la cámara escribió en la tarjeta iban ~3 h desfasadas respecto a la hora local
del equipo (detectado el 2026-08-08). Antes del evento: ajustar
`MENU → ⚙ Setup → Date/Time Setup` y `Area Setting`, y **volver a verificar** comparando
el EXIF de una toma de prueba contra `date -u`. Sin esto, correlacionar fotogramas con
las fases del eclipse será un lío. Preferir sellar los tiempos desde el host (`date -u`
al momento de cada captura) antes que confiar en el EXIF de la cámara.

## Hardware

| | |
|---|---|
| Cuerpo | **Sony a7R IIIA — ILCE-7RM3A** (serial `S01-6526017-D`) |
| USB IDs | `054c:0d9b` en PC Remote · `054c:0d99` en Mass Storage |
| Lente visto | Sony FE 200-600mm F5.6-6.3 G OSS |
| Firmware | **1.00 — es la última que existe** |

**No busques actualizaciones de firmware.** El ILCE-7RM3A salió con 1.00 y Sony nunca
publicó ninguna posterior. El `Update_ILCE7RM3V310.exe` que aparece en todos los
tutoriales es del **ILCE-7RM3 sin "A"**, que es hardware distinto, y no le sirve.
Confirmado por dos vías independientes: `DeviceVersion 1.0` por PTP y `rev=1.00` por
SCSI. Si aparece un updater algún día, se instala desde la partición Windows 11 del
equipo, nunca por Wine.

## Filtro solar

**SVBONY SV229**, comprado en AliExpress
([ítem 1005006140892163](https://es.aliexpress.com/item/1005006140892163.html)).
Copias locales de la ficha en `~/Downloads/Filtro Solar SVBONY SV229 80-118 mm y
118-159 mm.{html,pdf}`.

| | |
|---|---|
| Modelo | **SV229 — variante `W9183B`** (la de `80-118MM`, que es la que aparece seleccionada en la ficha del pedido) |
| Apertura libre | **103 mm** |
| Diámetro exterior del tubo admitido | **80 – 118 mm**; la otra variante (`W9183C`, apertura 140 mm) cubre 118 – 159 mm |
| Material | Lámina de **polímero** sobre **marco de aluminio** |
| Norma | **ISO 12312-2:2015** · aprobado por la AAS |
| Sujeción | Tapa roscada + **3 tornillos de apriete** con puntas de goma y ruedas de fijación |
| Color de la imagen | **Naranja** (no es el blanco-azulado de la Baader AstroSolar) |
| Envío / peso | Caja 23 × 22 × 6 cm, 0,5 kg |

### Densidad medida — NO son los ~16,6 pasos de un ND 5

**SVBONY no publica densidad óptica ni transmisión** en ningún sitio (comprobado en
AliExpress, `svbony.com` y `svbonyoptics.com`); solo declara la norma. Así que **se midió**
sobre los RAW, con un barrido de obturación dedicado.

| | |
|---|---|
| Atenuación del filtro | **23,1 pasos** (ND ≈ 6,9 · transmisión ~1,2×10⁻⁷) |
| Incertidumbre | **±0,3 pasos** por el modelo de cielo · ±0,4 por calibración absoluta |
| Frente a un ND 5,0 nominal | **≈ 6,5 pasos MÁS denso** |
| Medido el | 2026-08-12, barrido dedicado con el Sol a 56° |

Método: fotometría del disco solar sobre el RAW (`dcraw_emu -4 -h -o 0 -r 1 1 1 1 -W`,
nivel del disco como fracción de saturación), convertido a luminancia con
`L_sat = 120·N²/(ISO·t)` y contrastado con la luminancia real del disco solar
(1,88×10⁹ cd/m²). Herramienta: `tools/medir-filtro.py`.

La cifra buena sale del **barrido dedicado del 2026-08-12 a las 10:35–10:38 UTC**, con el
Sol a 56° (masa de aire 1,20): a esa altura la extinción vale solo 0,48 pasos, así que el
resultado casi no depende del modelo de cielo. Dos barridos de obturación a ISO 4000 fijo
dan `Y/(ISO·s)` **proporcional con 0,7 % de dispersión** entre 1/2000 y 1/250 — esa
linealidad es la verificación de que la medida es real y no un artefacto.

Las 50 tomas del 2026-08-11 al atardecer daban 22,5–22,9 por extrapolación a masa de aire
cero; la medida directa las corrige a 23,1. La diferencia era la nube fina que
contaminaba las tomas de Sol bajo.

> **El obturador a 1/8000 no sirve para medir.** Tres tomas idénticas dieron
> `Y/(ISO·s)` = 0,0450 · 0,0394 · 0,0377 — **0,25 pasos de dispersión** y hasta 0,5 pasos
> por encima de la recta. A la velocidad tope este cuerpo no es fotométricamente fiable.
> No afecta al anillo de diamante (satura de todos modos), pero sí a cualquier
> calibración: usa 1/2000 o más lento.

**Por qué no es nube disfrazada de filtro.** Era la duda seria, porque ayer había nube
media. Lo zanja la **aureola alrededor del disco**: con nube gruesa casi todo el haz
sale dispersado hacia delante y el halo se vuelve comparable al disco. Medido a 1,1
radios solares:

- tomas de las 17:07–17:10 UTC (Sol a 21°): **7,3 %** — y prácticamente igual (7,6 %)
  a 8,8°, pese a multiplicar la masa de aire por 2,3. Un halo que no escala con el
  camino atmosférico es del filtro y del lente, no del cielo.
- DSC05800, con nube visible cruzando el disco: **71 %**, diez veces más.

O sea: en las tomas que sirven **no había varios pasos de nube**, y los ~22 pasos son
del filtro.

**Consecuencias prácticas — esto es lo que rompió los parámetros del 2026-08-11:**

- Un cálculo hecho suponiendo ND 5 sale **~6,5 pasos corto** y da fotogramas negros. Es
  exactamente lo que pasó: `ISO 100 · 1/500 · f/9` dejó el disco al **0,23 %** de
  saturación.
- Lo que sí funcionó, medido: `ISO 3200 · 1/200 · f/6.3` con el Sol a 21° dejó el disco
  al 31 % — algo oscuro pero utilizable.
- A la altura de la totalidad (5,7°) la parcialidad filtrada pide **ISO 25600 · 1/160 ·
  f/6.3**. El equipo se queda al límite: este filtro está **sobredimensionado** para un
  eclipse a 5° de altura.

### Lo que condiciona el diseño

**El filtro es SOLO para la parcialidad. Durante la totalidad hay que QUITARLO.** Con
22 pasos la corona es invisible. Y la totalidad dura ~95 s: quitar el filtro es un paso
crítico de la secuencia, no un detalle. Con el Sol a ~5° el cañón apunta casi horizontal,
así que la tapa tiende a **caerse por gravedad** — el propio fabricante recomienda
asegurarla con cinta. Mismo criterio que con el anillo de enfoque: **cinta**.

**Regla útil que sale de los 23,1 pasos:** la corona interna (~1,1 R, unos 10⁻⁶ de la
fotosfera ≈ 19,9 pasos por debajo) queda **3,1 pasos por DEBAJO** de la exposición de la
parcialidad filtrada. Es decir: **la exposición que va bien con filtro sirve casi tal cual
para la corona interna al quitarlo**, tres pasos más corta. Corona media ≈ +1 paso,
corona externa ≈ +5 pasos.

**No viñetea, pero por poco.** A 600 mm f/6.3 la pupila de entrada es
600 / 6.3 = **95,2 mm**, contra los **103 mm** de apertura libre del filtro: sobran
~4 mm de radio. **Hay que centrarlo bien**; descentrado o torcido sí recorta.

**El diámetro exterior del 200-600 (~111,5 mm en su sección más ancha) cae dentro del
rango 80-118 mm**, así que la variante `W9183B` es la correcta — pero *esto está
calculado con la ficha del lente, no medido*. **Verificar con el filtro en la mano**
que asienta y que los tornillos agarran sobre el barril (probablemente con el
parasol quitado).

**El tinte naranja sesga fuertemente los canales.** El canal azul queda casi a cero, así
que en RAW el balance de blancos se corrige en revelado, pero el **ruido del canal azul
será alto** y `Auto ISO` mide sobre una escena teñida. Disparar RAW siempre y no fiarse
del JPG de cámara para juzgar exposición durante la parcialidad.

### Cómo se mide (ya hecho el 2026-08-12)

Un **barrido de obturación a ISO fijo**, con el Sol alto y despejado, a 600 mm o a la
focal que sea (la densidad no depende de la focal, solo de la apertura):

```bash
# f/6.3, ISO fijo, Sol alto: barrer de 1/2000 a 1/125
./tools/medir-filtro.py --lat 41.32791 --lon -2.14077 /ruta/DSC*.ARW
```

**La verificación no es acertar la exposición, es la linealidad.** La columna `filtro`
tiene que dar el mismo valor en todas las tomas `ok`; si el disco a 1/2000 y a 1/250 —dos
pasos de diferencia— coinciden, la medida es buena. El barrido del 12-ago dio 0,7 % de
dispersión entre las cuatro tomas de señal alta.

Las tomas útiles son las que dejan el disco entre 0,15 y 0,65 de saturación: por debajo
pesa el ruido, por encima recorta. **Empieza el barrido a 1/2000, no a 1/8000** (ver el
aviso del obturador, arriba).

### Centrado a 600 mm — verificado, no viñetea

A 600 mm f/6.3 la pupila de entrada (95,2 mm) casi llena la apertura libre del filtro
(103 mm): quedan **3,9 mm de margen radial**, contra los 30 mm que sobran a 270 mm. O sea
que el riesgo de recorte existe solo a 600 mm, y hay que comprobarlo ahí.

Comprobado el 2026-08-12 con DSC06006 (`600 mm · f/6.3 · ISO 4000 · 1/250`, Sol a 61°):

| | |
|---|---|
| Densidad medida a 600 mm | **23,17 pasos** — contra 23,05 a 270 mm |
| Uniformidad del núcleo del disco | **0,9 %** entre izquierda/derecha/arriba/abajo |
| Aureola a 1,1 R | 7,3 % — idéntica a la de 270 mm y a la del 11-ago |
| Área del disco | 243.017 px, la que toca a 600 mm |

**La prueba que discrimina es la uniformidad, no la densidad.** Un filtro descentrado
recorta la pupila por un lado y deja un gradiente en el disco; 0,9 % de diferencia entre
lados descarta eso. Los 0,12 pasos de más respecto a 270 mm son deriva atmosférica en los
40 min que separan las dos medidas, no recorte.

### Pendiente de verificar contra el hardware

- Confirmar que la unidad recibida es la `W9183B` (80-118 mm) y no la `W9183C`.
- Revisar la lámina a contraluz antes del evento (pinchazos, arrugas). Las "líneas
  onduladas" que el fabricante declara como normales no afectan; los agujeros sí.
- **El recorte APS-C sigue activado** — `FocalLengthIn35mmFormat: 900 mm` a 600 mm reales
  en DSC06006. Ponerlo en `Off` antes del evento (trampa 11).

## Herramientas

**Disponibles:** `gphoto2` 2.5.32 · `libgphoto2` · `darktable-cli` 5.6.0 ·
`rawtherapee-cli` · `dcraw_emu` · `raw-identify` · `udisksctl` · `python3` con `numpy` y `PIL`

**NO instaladas:** `exiftool` · ImageMagick (`convert`/`magick`) · `dcraw` · `rawpy`

Por lo tanto: metadatos de RAW con **`raw-identify -v`**, revelado RAW→JPG con
**`darktable-cli`**, análisis de píxeles con **PIL + numpy**.

## Modos USB

El modo se cambia **solo en el menú físico** (`MENU → ⚙ Setup → USB Connection`); no es
ajustable remotamente.

- **PC Remote** (`0d9b`) → PTP. `gphoto2` controla la cámara. La tarjeta **no** se expone.
- **Mass Storage** (`0d99`) → dispositivos de bloque SCSI (`sda` = tarjeta,
  `sdc` = volumen interno `PMHOME`). `gphoto2` no la ve en este modo.

El enlace negocia **480 Mbps (USB 2.0)**. El conector Multi/Micro USB del cuerpo es USB
2.0 por hardware; para 5 Gbps hace falta el puerto marcado `SS` (USB-C) con un cable de
datos. Irrelevante para control, relevante para transferencia masiva.

## Trampas de gphoto2 verificadas

Estas son las que cuestan horas si no se conocen:

**1. Usa nombres cortos con `--set-config-index`.** La ruta completa se ignora en
silencio, sin error:

```bash
gphoto2 --set-config-index capturemode=0                        # funciona
gphoto2 --set-config-index /main/capturesettings/capturemode=0  # se ignora
```

**2. `capturemode` (PTP `0x5013`) se cambia por la propiedad cruda.** Valores conocidos:
`1` = Single Shot, `32784` = Continuous Hi+ Speed.

```bash
gphoto2 --set-config /main/other/5013=32784   # Hi+
gphoto2 --set-config /main/other/5013=1       # toma única
```

La tabla interna de gphoto2 etiqueta `32784` como *"Continuous Low Speed"*; la ruta de
alto nivel lo reporta como *"Continuous Hi+ Speed"*. **La etiqueta correcta es la de
alto nivel** — verificado contra el dial físico.

**3. Sincroniza antes de leer.** Recién reconectada, o después de cualquier cambio en el
menú de la cámara, las propiedades salen como `Unknown value 0000`:

```bash
gphoto2 --wait-event=4s >/dev/null 2>&1   # luego ya lee bien
```

**4. `capturemode` se vuelve `Readonly: 1` mientras la cámara vacía el búfer a la
tarjeta.** Es temporal — esperar. No es una limitación del firmware.

**5. `capturetarget` NO es escribible por PTP.** Rechaza `card+sdram` sin dar error. El
destino real lo manda el menú:

```
MENU → ⚙ Setup → PC Remote Settings → Still Img. Save Dest.
```

**Este cuerpo solo ofrece dos valores: `PC Only` y `PC+Camera`.** No tiene `Camera Only`
— esa opción llegó con modelos posteriores. Verificado en el menú el 2026-08-08.

Con **`PC Only`** los fotogramas pasan por la RAM de la cámara camino al host y **se
pierden** si el script no los descarga. Ya costó 24 fotogramas. Para que lleguen a la
tarjeta hay que usar **`PC+Camera`** — pero eso arrastra la limitación de la sección
siguiente.

**6. La tarjeta nunca se expone por PTP en PC Remote.** `--storage-info` y `--list-files`
salen vacíos **incluso cuando la cámara sí está escribiendo a la tarjeta**. No los uses
para verificar si algo se guardó — dan falsos negativos. Verifica montando la tarjeta.

**7. Una ráfaga requiere UNA sola invocación de gphoto2.** Cada llamada abre y cierra la
sesión PTP, lo que suelta el disparador:

```bash
gphoto2 --set-config /main/actions/bulb=1 --wait-event=3s --set-config /main/actions/bulb=0
```

**8. El conteo de eventos `FILEADDED` subestima gravemente los fotogramas.** Una ráfaga
de 3 s en Hi+ reportó **4 eventos** pero escribió **32 archivos** en la tarjeta (~10,7
fps, la velocidad nominal). La ventana de `--wait-event` se cierra mientras la cámara
sigue disparando y encolando. **Nunca deduzcas número de fotogramas ni fps de los
eventos de gphoto2** — cuenta archivos en la tarjeta.

**9. Solo-lectura por PTP** (los manda el dial o el menú): `expprogram` (dial de modo),
`exposurecompensation`. **No expuestos en absoluto**: `Silent Shooting`, `Audio signals`,
tipo de obturador. Los diales de *drive mode* y *focus mode* están en el hombro izquierdo.

**10. `f-number` se recorta a la apertura máxima del lente.** Pedir `f/4` con el 200-600
devuelve `f/5.6` o `f/6.3` según el zoom, sin avisar.

**11. Vigila `sensorcrop`.** La cámara puede estar en recorte APS-C: entrega 5184×3464
(18 MP) en vez de los 42 MP del full-frame, y el EXIF reporta focal equivalente ×1.5.

## Búfer de la cámara y bloqueos silenciosos

`gphoto2 --list-all-config` expone **105 propiedades**. Las de `/main/other/*` son las
propiedades PTP crudas y muchas están **duplicadas** con alias de alto nivel (`iso` es
`d21e`, `capturemode` es `5013`, etc.). Únicas reales: ~45.

**`d215` "Objects in memory" es el contador del búfer.** Vale `0` con el búfer vacío;
con objetos pendientes devuelve `32768 + n` (se leyó `32790` con 22 pendientes y `32775`
con 7, contrastado contra el contador que muestra la cámara). **Sondearlo es la forma de
saber si la cámara está saturada.**

**Bloqueo silencioso: con el búfer ocupado la cámara deshabilita ajustes sin avisar.**
`capturemode` pasa a `Readonly`, `d235` pasa a `0`, y los comandos se **descartan
devolviendo `rc=0`**, sin ningún error. Por eso hay que comprobar `d215` **ANTES** de
enviar nada, no después: varias pruebas se dieron por válidas y no lo eran.

**Deadlock con `Still Img. Save Dest. = PC+Camera`.** Cada fotograma debe cumplir dos
destinos antes de liberar su hueco: escribirse en la tarjeta (rápido) y **ser recogido
por el host**. `gphoto2` arranca, recoge solo el objeto que disparó y termina — los demás
quedan pendientes de entrega para siempre. El contador se **congela**, y la cámara
muestra *"Writing to memory card. Unable to operate"* **con la luz roja APAGADA**.
Desconectar el cable USB cierra la sesión y lo libera todo de golpe.

**No hay antídoto por software en este cuerpo.** El remedio natural sería
`Still Img. Save Dest. = Camera Only`, pero **la a7R IIIA no tiene esa opción**: solo
`PC Only` y `PC+Camera`. Estando en PC Remote, *todo* fotograma queda encolado esperando
al host, siempre.

> **Consecuencia de diseño: en este cuerpo, control por gphoto2 y ráfagas a alta cadencia
> son incompatibles.** El búfer son ~70-80 fotogramas; solo 8 s en Hi+ ya son ~80. Vaciar
> la cola descargando tampoco sirve: a 19 MB por RAW sobre USB 2.0 son ~1,4 fps, lo que
> destruye la ráfaga. **Para disparar en ráfaga hay que hacerlo sin cable.** Desconectada,
> la cámara no encola para nadie y escribe a 10 fps sin atascarse.
>
> gphoto2 sigue siendo útil para **preconfigurar** la cámara y para pruebas de pocos
> fotogramas, no como disparador durante la totalidad.

- **No matar `gphoto2` con `timeout` en mitad de una transacción PTP** — deja objetos sin
  confirmar y agrava el atasco. Usar timeouts holgados.
- Luz roja **encendida** = escribiendo de verdad. Luz **apagada** + mensaje de escritura
  = este deadlock.

## Enfoque

Control: acción `manualfocus` (`RANGE −7..+7`, paso 1) o la propiedad cruda `d2d1`.

**Dos condiciones para que funcione**, y si falta alguna los comandos se ignoran en
silencio con `rc=0`:

1. **`d235` (Manual Focus Adjust Enabled) debe valer `1`** — depende del **lente**: con
   el Sony FE 200-600 vale `1`; con un Sigma 28-70 valía `0` en idénticas condiciones.
2. **Búfer vacío** (`d215 = 0`).

Comportamiento verificado contra la pantalla del cuerpo:

- **El signo funciona** y define la dirección.
- **La magnitud NO es un incremento acumulable**, es *cantidad de movimiento*. `7` mueve
  mucho más que siete veces `1`. **Sumar valores no significa nada** — no razonar en
  "unidades acumuladas".
- **Cerca de infinito, `-1` y `-3` no mueven nada apreciable** ni repetidos 20 veces;
  `-7` sí. Como el Sol está a infinito óptico, esa es justo la zona con **menos
  resolución** de control remoto.
- La escala que muestra la cámara **no son metros**.

**NO existe lectura de la posición de enfoque. El control es de lazo abierto.**
Comprobado de forma concluyente: volcado de las 105 propiedades con el enfoque en
**infinito** y otro en la **distancia mínima** — todo el recorrido mecánico del lente —
y el diff dio **cero diferencias**. No hay que volver a buscarla.

**Procedimiento para el eclipse:** enfocar a mano con la lupa de enfoque mirando la
pantalla, **inmovilizar el anillo con cinta** (el anillo es *focus-by-wire*: bloquear su
giro sí impide el cambio, aunque no da tope de infinito), y tratar el enfoque como
**parámetro fijo**. El script controla exposición y cadencia, **nunca enfoque** —
`manualfocus` solo sirve con una persona mirando la pantalla.

### Propiedades mal interpretadas (no repetir el error)

- **`d232`** no es la posición de enfoque. Descartada por el diff infinito↔mínimo.
- **`d214` "Zoom"** no es la distancia focal: es control de zoom motorizado y se queda
  en un valor constante con lentes no motorizados. Dio **el mismo valor con el 200-600
  y con el Sigma**, lo que casi lleva a un diagnóstico equivocado.
- **`d230` "Focus Magnifier Position"** es la posición del **recuadro de la lupa** en el
  encuadre (empaquetada como dos palabras de 16 bits → coordenadas de pantalla), no el
  enfoque.

## Exposición

En modo M con ISO fijo la exposición no se adapta y las tomas salen mal si la luz cambia.
Para que un script exponga correctamente sin poder medir la escena:

```bash
gphoto2 --set-config iso='Auto ISO'
```

El fotómetro es consistente y fiable: verificado ISO 125 @ 1/125 → ISO 400 @ 1/500, los
2 pasos exactos. Las tomas resultantes salieron con 0% de altas luces quemadas.

**Pero `Auto ISO` no sirve con el filtro puesto.** El disco solar ocupa una fracción
mínima de un cuadro por lo demás negro, así que la medición multizona mide el fondo.
En las pruebas del 2026-08-11 el `BrightnessValue` del EXIF salió entre −1,2 y −8,8 sin
correlación con el brillo real del disco. **Durante la parcialidad, exposición manual.**

### Tabla de exposición — punto definitivo, fotograma completo

**Fuente operativa: `docs/calibrada/`**, generado por `tools/generar-calibrada.py`. Lo de
aquí es el resumen; si hay discrepancia, manda el generador.

Dos vías de cálculo distintas **a propósito**:

- **Parcialidad (con filtro):** anclada en el barrido de calibración del 12-ago (Sol a 56°,
  cuatro tomas, 0,7 % de dispersión). Cancela los errores de calibración absoluta, que es
  lo que importa cuando el filtro domina la ecuación.
- **Totalidad (sin filtro):** vía fotométrica absoluta a partir del brillo de cada
  estructura relativo al disco solar. **El filtro no interviene aquí** — está fuera — y su
  incertidumbre no debe contaminar el cálculo.

Los dos caminos se cruzan y **coinciden en 0,10 pasos**, y la vía absoluta reproduce a Sol
alto la cifra clásica de las guías (ISO 800 · f/6.3 · 1/500 para corona interna) con 0,06
pasos de desviación. Objetivo: la estructura al 50 % de saturación en el RAW.

Obturación fija en 1/125 y el ISO subiendo según baja el Sol.

| parcialidad · con filtro | hora Madrid | altura | **600 mm f/6.3** | **200 mm f/5.6** |
|---|---|---|---|---|
| −60 min | 19:29 | 17,9° | ISO 3200 · 1/125 | ISO 2500 · 1/125 |
| −40 min | 19:49 | 14,2° | ISO 4000 · 1/125 | ISO 3200 · 1/125 |
| −30 min | 19:59 | 12,3° | ISO 5000 · 1/125 | ISO 4000 · 1/125 |
| −20 min | 20:09 | 10,5° | ISO 6400 · 1/125 | ISO 5000 · 1/125 |
| −10 min | 20:19 | 8,7° | ISO 8000 · 1/125 | ISO 6400 · 1/125 |
| −5 min | 20:24 | 7,8° | ISO 10000 · 1/125 | ISO 8000 · 1/125 |
| −60 s | 20:28 | 7,1° | ISO 12800 · 1/125 | ISO 10000 · 1/125 |

### Totalidad — SIN filtro, Sol a 6,7°, extinción 3,2 pasos

Referencia: la parcialidad filtrada en C2 pide `ISO·s = 97`.

| estructura | pasos bajo la fotosfera | vs. parcialidad | 600 mm | 200 mm |
|---|---|---|---|---|
| Perlas de Baily / diamante | 0,0 | **−23,0 p** | satura — inevitable | satura — inevitable |
| Cromosfera | 15,9 | **−7,1 p** | ISO 1600 · 1/2000 | ISO 1600 · 1/2500 |
| Protuberancias | 16,9 | **−6,1 p** | ISO 1600 · 1/1000 | ISO 1600 · 1/1250 |
| **Corona interna** ~1,1 R | 19,9 | **−3,1 p** | ISO 16000 · 1/1250 | ISO 4000 · 1/400 |
| **Corona media** ~2 R | 24,0 | **+1,0 p** | ISO 16000 · 1/80 | ISO 4000 · 1/25 |
| Corona externa ~4 R | 27,9 | **+4,9 p** | ISO 16000 · 1/6 | ISO 4000 · 0,6 s |

**Un solo `BRK C 1.0 EV × 9` cubre toda la corona.** De la interna a la externa hay 8,0
pasos y la serie cubre exactamente 8:

| | ISO | centro | serie | extremo largo vs. arrastre |
|---|---|---|---|---|
| **600 mm** | 16000 | 1/80 | 1/1250 → 1/5 | 0,20 s contra 0,21 s |
| **200 mm** | 4000 | 1/30 | 1/500 → 0,5 s | 0,50 s contra 0,62 s |

El ISO lo fija el **extremo largo**, no el centro: es el único fotograma que puede
arrastrar, y cada paso de ISO de más es ruido en los nueve.

**Límite de arrastre: 0,21 s a 600 mm y 0,62 s a 200 mm** (2 px con el Sol
moviéndose a 15″/s). No depende del recorte APS-C: el paso de píxel es el mismo, y la
exposición tampoco — el recorte solo cambia el encuadre.

**Bracketing ±2 pasos en la parcialidad.** Lo que queda de incertidumbre no es el filtro
—ya está medido— sino el **cielo**: `k` puede ir de 0,20 con aire limpio a 0,40 con
calima, y a la altura de la totalidad eso son ±1,2 pasos.

> **La corona externa es un intento, no una promesa.** La posición `3` va a parámetros
> mínimos, centrada justo en el límite de arrastre. A 600 mm los fotogramas largos
> arrastran; a 200 mm hay tres veces más margen. Se mantiene a propósito.

## Comandos

```bash
# detectar y estado
gphoto2 --auto-detect
gphoto2 --summary
gphoto2 --get-config batterylevel
for c in capturemode expprogram shutterspeed f-number iso; do
  printf "%-14s %s\n" "$c" "$(gphoto2 --get-config $c 2>/dev/null|grep '^Current'|cut -d' ' -f2-)"
done

# capturar
gphoto2 --capture-image                                        # deja en cámara
gphoto2 --capture-image-and-download --filename "photos/%Y%m%d-%H%M%S.%C"

# revelar y analizar RAW
raw-identify -v photos/FILE.ARW                                # ISO, obturador, lente, tamaño
darktable-cli photos/FILE.ARW photos/FILE.jpg                  # resolución completa
darktable-cli photos/FILE.ARW out.jpg --width 1400 --height 1400

# montar la tarjeta EN SOLO LECTURA para verificar
udisksctl mount -b /dev/mmcblk0p1 --options ro                 # → /run/media/$USER/disk
find /run/media/$USER/disk/DCIM -name '*.ARW' -printf '%p\t%s\n' | sort
udisksctl unmount -b /dev/mmcblk0p1
```

Si GVFS secuestra la cámara (`Could not claim the USB device`):

```bash
gio mount -s gphoto2 2>/dev/null; pkill -f gvfs-gphoto2-volume-monitor
```

## Seguridad de datos

- **Luz roja de acceso ENCENDIDA = está escribiendo de verdad.** No apagar, no abrir la
  tapa de la tarjeta, no sacar la batería.
- **Luz APAGADA pero la cámara dice "Writing to memory card. Unable to operate"** = no
  está escribiendo; es la sesión PTP que tiene la cámara tomada. **Desconectar el cable
  USB** la libera, y es seguro porque el cuerpo se alimenta de su propia batería.
- El vaciado de búfer puede quedar **en deadlock** esperando a un host que dejó de
  escuchar (pasa cuando gphoto2 termina sin recoger los fotogramas). Desconectar el USB
  lo resuelve. Verificado: los 32 archivos sobrevivieron intactos, incluido el último.
- Preferir el **interruptor** antes que sacar batería o tarjeta: le da al firmware
  oportunidad de cerrar ordenadamente.
- PC Remote **consume batería rápido** (42% → 26% en minutos). Para scripts programados,
  alimentación externa.

## Convenciones

- Las capturas y los JPG revelados van en **`photos/`**, que está en `.gitignore`.
- Los logs de los scripts van en `logs/`, también ignorado.
- Git: rama **`main`**, remoto `origin` en
  `github.com:alexkander/202608-eclipse-scripts`.

### Este archivo es el único sitio donde vive el conocimiento del hardware

Todo lo que se aprenda de la cámara, del filtro o del montaje va **aquí**, no a
la memoria del agente ni a notas fuera del repo. Ya se intentó mantener las dos
copias y empezaron a contradecirse el mismo día: la memoria decía 22,5 pasos de
densidad cuando la medida buena de este archivo era 23,1.

Corolario para quien lea algo que parezca raro: casi todo lo de aquí está
**medido contra el hardware**, y varias conclusiones contradicen los foros y la
propia interfaz de la cámara. Antes de "corregirlo", vuelve a medirlo.

### No commitear sin que el usuario lo pida

**Nunca hagas `commit` ni `push` por iniciativa propia.** Haz los cambios, déjalos
en el working tree, y espera a que el usuario lo pida explícitamente.

Que haya pedido un commit antes **no autoriza los siguientes**: cada uno se pide
por separado. El usuario quiere revisar el diff antes de que quede fijado, y un
commit anticipado le quita esa oportunidad.

Cuando termines un bloque de cambios, di qué quedó sin commitear y para.
