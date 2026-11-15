#!/usr/bin/env bash
#
# verificar-presets-600mm.sh — GENERADO por tools/generar-calibrada.py
#
#   NO EDITAR A MANO. Cambia el generador y vuelve a ejecutarlo.
#
# Comprueba que las ranuras de Memory Recall guardadas coinciden con los
# parámetros calculados para 600 mm f/6.3 desde 41.32791N 2.14077W.
#
# SOLO LECTURA: este script no ejecuta ni un --set-config. Si algo no cuadra
# te lo dice, pero no lo toca — corregirlo es volver a registrar la ranura con
# scripts/registrar-presets-600mm.sh.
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
PRESETS=(
  "M2|F2 · creciente fino final — CON FILTRO|Continuous Hi+ Speed|1/125|12800"
  "1|T2/T6 · cromosfera + protuberancias|Continuous Hi+ Speed|1/1000|1600"
  "2|T3/T5 · corona · serie HDR|Bracketing C 1.0 Steps 9 Pictures|1/80|16000"
  "3|T4 · corona externa — parámetros mínimos|Bracketing C 1.0 Steps 5 Pictures|1/5|25600"
  "M3|Luz cenicienta · disco lunar|Bracketing C 1.0 Steps 3 Pictures|1|25600"
  "M4|Serie de corona rápida (plan B)|Bracketing C 2.0 Steps 5 Pictures|1/80|16000"
  "M1|T1/T7 · diamante + perlas de Baily|Continuous Hi+ Speed|1/8000|1600"
)

# Comunes a todas las ranuras: MR graba el estado completo, así que si alguno
# de estos está mal, está mal en las siete.
COMUNES=(
  "f-number|f/6.3"
  "imagequality|RAW"
  "imagesize|Large"
  "focusmode|Manual"
  "whitebalance|Daylight"
  "exposuremetermode|Multi"
  "aspectratio|3:2"
  "dro|Off"
)

MODO_M_LABEL="Continuous Hi+ Speed"
MODO_M_SHUTTER="1/8000"
MODO_M_ISO="1600"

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

  Verificación de 600 mm f/6.3 — solo lectura, no se cambia nada.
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
if [[ "$_crop" == "Off" || "$_crop" == "0" ]]; then
  ok "$(printf '%-16s %s' sensorcrop "$_crop")"
else
  err "sensorcrop = '$_crop' — esta variante requiere fotograma completo (recorte en Off)"
  warn "Recortado solo caben 2,8 radios solares en vertical, contra 4,3 sin recortar."
  warn "MR lo graba dentro de cada ranura, así que hay que corregirlo y VOLVER A"
  warn "REGISTRARLAS todas:  MENU -> camara1 -> APS-C/Super 35mm -> Off"
fi

head_ "RESUMEN"
for r in "${RESUMEN[@]}"; do printf '  %b\n' "$r"; done
echo
if (( FAILS )); then
  printf '  %s%d valor(es) incorrecto(s) en total.%s\n' "$C_ERR" "$FAILS" "$C_OFF"
  printf '  Vuelve a registrar las ranuras marcadas con  scripts/registrar-presets-600mm.sh\n\n'
  exit 1
fi
printf '  %sTodas las ranuras coinciden con lo calculado para 600 mm.%s\n\n' "$C_OK" "$C_OFF"
