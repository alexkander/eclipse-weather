#!/usr/bin/env bash
#
# totalidad.sh — secuencia de captura para los 95 s de totalidad
# Eclipse total del 12 de agosto de 2026 · Teruel, España
#
# Funciona sin internet. Todas las fotos quedan EN LA TARJETA:
# el script nunca descarga nada ni abre transferencias al PC.
#
# Requisitos en la cámara ANTES de ejecutar (no son ajustables por PTP):
#   MENU → Setup → USB Connection            = PC Remote
#   MENU → Setup → PC Remote Settings
#          → Still Img. Save Dest.           = Camera Only
#   Enfoque manual al infinito, anillo fijado con cinta
#   APS-C/Super 35mm                          = Off
#
# Uso:
#   ./totalidad.sh              ejecuta de verdad
#   ./totalidad.sh --dry-run    ensaya el flujo sin tocar la cámara
#
set -uo pipefail

DRY_RUN=0
[[ "${1:-}" == "--dry-run" ]] && DRY_RUN=1

# ─────────────────────────────────────────────────────────────────────
# Parámetros de cada etapa
#
# HOLD = segundos que se mantiene el disparador pulsado.
# Para los barridos de bracketing es el tiempo que tarda la cámara en
# soltar la serie completa. CALIBRAR EN ENSAYO: si un barrido sale
# incompleto, subirlo; si sobra tiempo, bajarlo.
# ─────────────────────────────────────────────────────────────────────

F2_SHUTTER="1/250";  F2_ISO="200";  F2_MODE_IDX=1;  F2_MODE_RAW=32784   # Cont. Hi+
F2_HOLD=2.0                       # duración de cada ráfaga del bucle

T1_SHUTTER="1/6400"; T1_ISO="800"; T1_MODE_IDX=1;  T1_MODE_RAW=32784   # Cont. Hi+
T1_DURATION=8

T2_SHUTTER="1/3200"; T2_ISO="800"; T2_MODE_IDX=1;  T2_MODE_RAW=32784   # Cont. Hi+
T2_DURATION=8

T3_SHUTTER="1/200";  T3_ISO="800"; T3_MODE_IDX=25; T3_MODE_RAW=35089   # BRK C 1.0 x9
T3_SWEEPS=5; T3_HOLD=2.5; T3_BUDGET=22

T4_SHUTTER="1/3";    T4_ISO="800"; T4_MODE_IDX=24; T4_MODE_RAW=34065   # BRK C 1.0 x5
T4_SWEEPS=3; T4_HOLD=4.5; T4_BUDGET=17

T5_SHUTTER="1/200";  T5_ISO="800"; T5_MODE_IDX=25; T5_MODE_RAW=35089   # BRK C 1.0 x9
T5_SWEEPS=5; T5_HOLD=2.5; T5_BUDGET=22

T6_SHUTTER="1/3200"; T6_ISO="800"; T6_MODE_IDX=1;  T6_MODE_RAW=32784   # Cont. Hi+
T6_DURATION=10

T7_SHUTTER="1/6400"; T7_ISO="800"; T7_MODE_IDX=1;  T7_MODE_RAW=32784   # Cont. Hi+
T7_DURATION=11

APERTURE="f/6.3"                  # constante toda la sesión

LOG="$(dirname "$0")/../logs/totalidad-$(date -u +%Y%m%dT%H%M%SZ).log"
mkdir -p "$(dirname "$LOG")"

# ─────────────────────────────────────────────────────────────────────
# Utilidades
# ─────────────────────────────────────────────────────────────────────

C_OK=$'\033[32m'; C_WARN=$'\033[33m'; C_ERR=$'\033[31m'
C_HEAD=$'\033[1;36m'; C_DIM=$'\033[2m'; C_OFF=$'\033[0m'

log(){ printf '%s  %s\n' "$(date -u +%H:%M:%S.%2N)" "$*" | tee -a "$LOG"; }
head_(){ printf '\n%s══ %s %s\n' "$C_HEAD" "$*" "$C_OFF" | tee -a "$LOG"; }
ok(){   log "${C_OK}  ok${C_OFF}   $*"; }
warn(){ log "${C_WARN}  AVISO${C_OFF} $*"; }
err(){  log "${C_ERR}  ERROR${C_OFF} $*"; }

gp(){
  if (( DRY_RUN )); then printf '%s[dry] gphoto2 %s%s\n' "$C_DIM" "$*" "$C_OFF" >&2; return 0; fi
  timeout 60 gphoto2 "$@" 2>&1
}

# Lee el valor actual de una propiedad
get(){
  (( DRY_RUN )) && { echo "<dry>"; return; }
  timeout 30 gphoto2 --get-config "$1" 2>/dev/null | grep '^Current' | cut -d' ' -f2-
}

# Objetos pendientes en el búfer. 0 = vacío.
# La cámara devuelve 32768+n cuando hay pendientes.
buffer_count(){
  (( DRY_RUN )) && { echo 0; return; }
  local v; v=$(get /main/other/d215)
  [[ -z "$v" || ! "$v" =~ ^[0-9]+$ ]] && { echo -1; return; }
  (( v >= 32768 )) && echo $(( v - 32768 )) || echo "$v"
}

# La cámara descarta ajustes EN SILENCIO mientras vacía el búfer.
# Hay que comprobarlo ANTES de configurar, no después.
assert_free(){
  local n; n=$(buffer_count)
  if (( n > 0 )); then
    warn "búfer con $n objetos pendientes — la cámara puede ignorar los ajustes"
  elif (( n < 0 )); then
    warn "no se pudo leer el búfer (d215)"
  fi
}

# Ajuste verificado. Esta cámara acepta comandos y no los aplica, sin dar error.
set_verified(){
  local name="$1" want="$2" got
  gp --set-config "$name=$want" >/dev/null
  got=$(get "$name")
  if (( DRY_RUN )); then ok "$name = $want"; return 0; fi
  if [[ "$got" == "$want" ]]; then ok "$name = $got"; return 0; fi
  gp --set-config "$name=$want" >/dev/null          # un reintento
  got=$(get "$name")
  if [[ "$got" == "$want" ]]; then ok "$name = $got (2º intento)"; return 0; fi
  err "$name: pedido '$want', quedó '$got'"; return 1
}

# capturemode necesita trato especial: la ruta completa se ignora en
# silencio, y según el estado funciona el nombre corto por índice o la
# propiedad PTP cruda. Se prueban los dos.
set_capturemode(){
  local idx="$1" raw="$2" label="$3" got
  gp --set-config-index "capturemode=$idx" >/dev/null
  got=$(get capturemode)
  if (( DRY_RUN )); then ok "capturemode = $label"; return 0; fi
  [[ "$got" == "$label" ]] && { ok "capturemode = $got"; return 0; }
  gp --set-config "/main/other/5013=$raw" >/dev/null
  got=$(get capturemode)
  [[ "$got" == "$label" ]] && { ok "capturemode = $got (vía PTP cruda)"; return 0; }
  err "capturemode: pedido '$label', quedó '$got'"; return 1
}

# UNA sola invocación de gphoto2: cada llamada abre y cierra la sesión
# PTP, y cerrarla suelta el disparador. Pulsar y soltar en llamadas
# separadas no produce ráfaga.
hold_shutter(){
  local secs="$1"
  gp --set-config /main/actions/bulb=1 \
     --wait-event="${secs}s" \
     --set-config /main/actions/bulb=0 >/dev/null
}

# Suelta el disparador pase lo que pase al salir
release_on_exit(){
  (( DRY_RUN )) && return
  timeout 20 gphoto2 --set-config /main/actions/bulb=0 >/dev/null 2>&1
}
trap release_on_exit EXIT INT TERM

# Sin terminal, `read < /dev/tty` falla al instante en vez de esperar, y el
# script se saltaría TODAS las pausas — incluida la de quitar el filtro —
# encadenando las siete ráfagas sin control. Se comprueba en el preflight,
# antes de tocar la cámara.
require_tty(){
  if ! { exec 3< /dev/tty; } 2>/dev/null; then
    err "no hay terminal interactiva (/dev/tty)."
    err "este script necesita que pulses ENTER: ejecútalo a mano en tu consola."
    exit 1
  fi
  exec 3<&-
}

wait_enter(){
  printf '\n%s>>> %s — pulsa ENTER%s\n' "$C_HEAD" "$1" "$C_OFF"
  if ! read -r _ < /dev/tty; then
    err "se perdió la terminal durante la espera — abortando por seguridad"
    exit 1
  fi
  log "ENTER recibido: $1"
}

# Aplica los ajustes de una etapa
stage_setup(){
  local name="$1" shutter="$2" iso="$3" midx="$4" mraw="$5" mlabel="$6"
  head_ "$name — configurando"
  assert_free
  set_capturemode "$midx" "$mraw" "$mlabel"
  set_verified shutterspeed "$shutter"
  set_verified iso "$iso"
}

# Ráfaga de duración fija
stage_burst(){
  local name="$1" secs="$2" t0 t1
  log "$name — disparando ${secs}s"
  t0=$(date -u +%s.%N)
  hold_shutter "$secs"
  t1=$(date -u +%s.%N)
  log "$name — hecho en $(awk -v a="$t0" -v b="$t1" 'BEGIN{printf "%.1f", b-a}')s"
}

# N barridos de bracketing con techo de tiempo duro
stage_sweeps(){
  local name="$1" n="$2" hold="$3" budget="$4" i t0 now el
  log "$name — $n barridos, techo ${budget}s"
  t0=$(date -u +%s.%N)
  for (( i=1; i<=n; i++ )); do
    now=$(date -u +%s.%N)
    el=$(awk -v a="$t0" -v b="$now" 'BEGIN{printf "%.1f", b-a}')
    # ¿cabe otro barrido entero dentro del presupuesto?
    if awk -v e="$el" -v h="$hold" -v b="$budget" 'BEGIN{exit !(e+h+0.6 > b)}'; then
      warn "$name — corto en el barrido $i/$n para no pasar de ${budget}s (van ${el}s)"
      break
    fi
    printf '    barrido %d/%d  (t+%ss)\n' "$i" "$n" "$el" | tee -a "$LOG"
    hold_shutter "$hold"
  done
  now=$(date -u +%s.%N)
  el=$(awk -v a="$t0" -v b="$now" 'BEGIN{printf "%.1f", b-a}')
  log "$name — hecho en ${el}s (techo ${budget}s)"
}

# ─────────────────────────────────────────────────────────────────────
# Preflight
# ─────────────────────────────────────────────────────────────────────

head_ "PREFLIGHT"
require_tty
(( DRY_RUN )) && warn "MODO ENSAYO — no se toca la cámara"
log "log: $LOG"

if (( ! DRY_RUN )); then
  if ! timeout 30 gphoto2 --auto-detect 2>/dev/null | grep -q ILCE; then
    err "cámara no detectada. ¿USB Connection = PC Remote?"; exit 1
  fi
  ok "cámara detectada"
  # Recién conectada devuelve 'Unknown value 0000' hasta que sincroniza
  timeout 45 gphoto2 --wait-event=4s >/dev/null 2>&1
  ok "propiedades sincronizadas"
fi

set_verified f-number "$APERTURE"

printf '\n  %-24s %s\n' "batería"        "$(get batterylevel)"
printf '  %-24s %s\n'   "capturetarget"  "$(get capturetarget)"
printf '  %-24s %s\n'   "sensorcrop"     "$(get sensorcrop)"
printf '  %-24s %s\n'   "focusmode"      "$(get focusmode)"
printf '  %-24s %s\n'   "imagequality"   "$(get imagequality)"
printf '  %-24s %s\n'   "whitebalance"   "$(get whitebalance)"
printf '  %-24s %s\n'   "expprogram"     "$(get expprogram)"
printf '  %-24s %s objetos\n' "búfer"    "$(buffer_count)"

cat <<'EOF'

  Comprueba a mano antes de seguir:
    · Still Img. Save Dest. = Camera Only   (las fotos NO se descargan)
    · sensorcrop = Off, focusmode = Manual, expprogram = M
    · enfoque al infinito y anillo con cinta
    · FILTRO SOLAR PUESTO
EOF

# ─────────────────────────────────────────────────────────────────────
# Secuencia
# ─────────────────────────────────────────────────────────────────────

stage_setup "F2 · creciente final" "$F2_SHUTTER" "$F2_ISO" \
            "$F2_MODE_IDX" "$F2_MODE_RAW" "Continuous Hi+ Speed"

wait_enter "F2 listo — CON FILTRO. Empezar el barrido"

head_ "F2 — disparando en bucle"
log "pulsa ENTER para parar"
while :; do
  stage_burst "F2" "$F2_HOLD"
  if read -r -t 0.1 _ < /dev/tty 2>/dev/null; then
    log "F2 — parada solicitada"; break
  fi
done

cat <<EOF

${C_ERR}  ╔══════════════════════════════════════════════╗
  ║  QUITA EL FILTRO SOLAR AHORA                 ║
  ║  A partir de aquí se dispara sin filtro.     ║
  ╚══════════════════════════════════════════════╝${C_OFF}
EOF

wait_enter "Filtro FUERA — empezar la totalidad"

TOT_T0=$(date -u +%s.%N)
log "TOTALIDAD — inicio"

stage_setup "T1 · diamante + perlas C2" "$T1_SHUTTER" "$T1_ISO" \
            "$T1_MODE_IDX" "$T1_MODE_RAW" "Continuous Hi+ Speed"
stage_burst "T1" "$T1_DURATION"

stage_setup "T2 · cromosfera + protuberancias" "$T2_SHUTTER" "$T2_ISO" \
            "$T2_MODE_IDX" "$T2_MODE_RAW" "Continuous Hi+ Speed"
stage_burst "T2" "$T2_DURATION"

stage_setup "T3 · corona HDR (barrido A)" "$T3_SHUTTER" "$T3_ISO" \
            "$T3_MODE_IDX" "$T3_MODE_RAW" "Bracketing C 1.0 Steps 9 Pictures"
stage_sweeps "T3" "$T3_SWEEPS" "$T3_HOLD" "$T3_BUDGET"

stage_setup "T4 · corona externa + cenicienta" "$T4_SHUTTER" "$T4_ISO" \
            "$T4_MODE_IDX" "$T4_MODE_RAW" "Bracketing C 1.0 Steps 5 Pictures"
stage_sweeps "T4" "$T4_SWEEPS" "$T4_HOLD" "$T4_BUDGET"

stage_setup "T5 · corona HDR (barrido B)" "$T5_SHUTTER" "$T5_ISO" \
            "$T5_MODE_IDX" "$T5_MODE_RAW" "Bracketing C 1.0 Steps 9 Pictures"
stage_sweeps "T5" "$T5_SWEEPS" "$T5_HOLD" "$T5_BUDGET"

printf '  %s(t+%ss desde el inicio de la totalidad)%s\n' \
  "$C_DIM" "$(awk -v a="$TOT_T0" -v b="$(date -u +%s.%N)" 'BEGIN{printf "%.1f", b-a}')" "$C_OFF"

wait_enter "Mira el eclipse. Continuar hacia C3"

stage_setup "T6 · cromosfera C3" "$T6_SHUTTER" "$T6_ISO" \
            "$T6_MODE_IDX" "$T6_MODE_RAW" "Continuous Hi+ Speed"
stage_burst "T6" "$T6_DURATION"

stage_setup "T7 · perlas C3 + diamante" "$T7_SHUTTER" "$T7_ISO" \
            "$T7_MODE_IDX" "$T7_MODE_RAW" "Continuous Hi+ Speed"
stage_burst "T7" "$T7_DURATION"

cat <<EOF

${C_ERR}  ╔══════════════════════════════════════════════╗
  ║  VUELVE A PONER EL FILTRO SOLAR              ║
  ╚══════════════════════════════════════════════╝${C_OFF}
EOF

head_ "FIN"
log "totalidad: $(awk -v a="$TOT_T0" -v b="$(date -u +%s.%N)" 'BEGIN{printf "%.1f", b-a}')s"
log "búfer: $(buffer_count) objetos pendientes — déjalo vaciar antes de desconectar"
log "log guardado en $LOG"
