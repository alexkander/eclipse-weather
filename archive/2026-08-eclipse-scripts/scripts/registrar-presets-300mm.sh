#!/usr/bin/env bash
#
# registrar-presets-300mm.sh — GENERADO por tools/generar-calibrada.py
#
#   NO EDITAR A MANO. Cambia el generador y vuelve a ejecutarlo, o los valores
#   se desincronizarán de docs/calibrada/.
#
# Ranuras de Memory Recall para el eclipse del 12-ago-2026 desde
# 41.32791N 2.14077W, con el FE 200-600 a **300 mm f/6.3**.
#
# De dónde salen los valores:
#   · parcialidad (M2): filtro medido en 23,1 pasos — un ND 5 se queda 6,5 corto
#   · totalidad: fotometría absoluta, el filtro NO interviene
#   · el ISO de la corona lo fija el extremo largo del bracket, que es el único
#     fotograma que puede arrastrar (0,41 s a esta focal)
#
# Comprobar antes: recorte APS-C en Off, y el dial de modo en M.
#
# Deja los ajustes comunes, y luego para cada ranura configura sus valores,
# los verifica, y te para para que guardes en la cámara con:
#
#     MENU → 📷1 → MR Memory → <ranura> → botón central
#
# El script NO puede guardar los MR: no están expuestos por PTP. Pone los
# valores; tú aprietas el botón.
#
# REQUISITO: el dial de modo tiene que estar en M durante toda la sesión.
# MR graba el estado completo, incluido el modo de exposición, así que desde
# cualquier otra posición los presets saldrían mal. El script lo comprueba al
# empezar y antes de cada ranura, y no avanza hasta que esté en M.
#
# No dispara ninguna foto.
#
set -uo pipefail

C_OK=$'\033[32m'; C_WARN=$'\033[33m'; C_ERR=$'\033[31m'
C_HEAD=$'\033[1;36m'; C_DIM=$'\033[2m'; C_OFF=$'\033[0m'
FAILS=0

ok(){   printf '  %sok%s     %s\n' "$C_OK"   "$C_OFF" "$*"; }
warn(){ printf '  %sAVISO%s  %s\n' "$C_WARN" "$C_OFF" "$*"; }
err(){  printf '  %sERROR%s  %s\n' "$C_ERR"  "$C_OFF" "$*"; FAILS=$((FAILS+1)); }
head_(){ printf '\n%s══ %s%s\n' "$C_HEAD" "$*" "$C_OFF"; }

get(){ timeout 30 gphoto2 --get-config "$1" 2>/dev/null | grep '^Current' | cut -d' ' -f2-; }
choices(){ timeout 30 gphoto2 --get-config "$1" 2>/dev/null | grep '^Choice' | sed 's/^/       /'; }

# Sin terminal, `read < /dev/tty` falla al instante en vez de esperar y el
# script se saltaría todas las pausas. Se comprueba antes de nada.
require_tty(){
  if ! { exec 3< /dev/tty; } 2>/dev/null; then
    err "no hay terminal interactiva: ejecuta este script a mano en tu consola."
    exit 1
  fi
  exec 3<&-
}
wait_enter(){
  printf '\n%s>>> %s%s\n    [ENTER] ' "$C_HEAD" "$1" "$C_OFF"
  read -r _ < /dev/tty || { err "terminal perdida"; exit 1; }
}

# Esta cámara acepta comandos y no los aplica, devolviendo rc=0 igualmente.
# Todo ajuste se lee de vuelta.
set_verified(){
  local name="$1" want="$2" got
  timeout 30 gphoto2 --set-config "$name=$want" >/dev/null 2>&1
  got=$(get "$name")
  [[ "$got" == "$want" ]] && { ok "$(printf '%-18s %s' "$name" "$got")"; return 0; }
  timeout 30 gphoto2 --set-config "$name=$want" >/dev/null 2>&1
  got=$(get "$name")
  [[ "$got" == "$want" ]] && { ok "$(printf '%-18s %s (2º intento)' "$name" "$got")"; return 0; }
  err "$name: pedido '$want', quedó '$got'"
  printf '%s     opciones disponibles:%s\n' "$C_DIM" "$C_OFF"; choices "$name"
}

# Solo lectura por PTP: se comprueba, no se ajusta.
check_ro(){
  local name="$1" want="$2" got; got=$(get "$name")
  [[ "$got" == "$want" ]] && ok "$(printf '%-18s %s' "$name" "$got")" \
    || err "$name = '$got', debería ser '$want' — cámbialo en la cámara"
}

# capturemode ignora la ruta completa en silencio; según el estado entra por
# el nombre corto con índice o por la propiedad PTP cruda. Se prueban ambos.
set_capturemode(){
  local idx="$1" raw="$2" label="$3" got
  timeout 30 gphoto2 --set-config-index "capturemode=$idx" >/dev/null 2>&1
  got=$(get capturemode)
  [[ "$got" == "$label" ]] && { ok "$(printf '%-18s %s' capturemode "$got")"; return 0; }
  timeout 30 gphoto2 --set-config "/main/other/5013=$raw" >/dev/null 2>&1
  got=$(get capturemode)
  [[ "$got" == "$label" ]] && { ok "$(printf '%-18s %s (PTP cruda)' capturemode "$got")"; return 0; }
  err "capturemode: pedido '$label', quedó '$got'"
}

# TODA la configuración tiene que hacerse con el dial en M.
#
# `MR Memory` graba el estado completo, y eso incluye el modo de exposición.
# Con el dial en P/A/S quedaría ese modo dentro del preset; con el dial en una
# posición numérica estarías recuperando en vez de configurando. En ambos casos
# el preset sale mal y no te enterarías hasta el día 12.
#
# No aborta: espera a que lo corrijas, para no tirar lo ya registrado.
require_M(){
  local got
  while :; do
    got=$(get expprogram)
    [[ "$got" == "M" ]] && { ok "$(printf '%-18s %s' expprogram "$got")"; return 0; }
    printf '  %sALTO%s   expprogram = %s — la configuración debe hacerse en modo M\n' \
      "$C_ERR" "$C_OFF" "${got:-sin respuesta}"
    printf '         Gira el dial de modo a M. En otra posición, el preset\n'
    printf '         guardaría el modo de exposición equivocado.\n'
    wait_enter "Dial en M · reintentar (Ctrl-C para salir)"
    timeout 45 gphoto2 --wait-event=3s >/dev/null 2>&1
  done
}

# La cámara descarta ajustes EN SILENCIO mientras vacía el búfer.
check_buffer(){
  local v; v=$(get /main/other/d215)
  if [[ "$v" =~ ^[0-9]+$ ]]; then
    (( v >= 32768 )) && v=$(( v - 32768 ))
    (( v > 0 )) && warn "búfer con $v objetos pendientes — los ajustes pueden ignorarse" \
                || ok "búfer vacío"
  else
    warn "no se pudo leer el búfer (d215)"
  fi
}

# ── Definición de las ranuras ────────────────────────────────────────
#
# Reparto pensado para que la TOTALIDAD use solo posiciones del dial.
# M1-M4 viven en la tarjeta y la cámara bloquea su acceso mientras vacía
# el búfer — que durante la totalidad estará lleno casi todo el rato.
# Las cuatro etapas de la totalidad van a M, 1, 2 y 3, que son memoria
# interna y siempre están disponibles.
#
# ranura | etiqueta | idx | raw | modo | velocidad | iso
PRESETS=(
  "M2|F2 · creciente fino final — CON FILTRO|1|32784|Continuous Hi+ Speed|1/125|12800"
  "1|T2/T6 · cromosfera + protuberancias|1|32784|Continuous Hi+ Speed|1/1000|1600"
  "2|T3/T5 · corona · serie HDR|25|35089|Bracketing C 1.0 Steps 9 Pictures|1/40|8000"
  "3|T4 · corona externa — parámetros mínimos|24|34065|Bracketing C 1.0 Steps 5 Pictures|4/10|25600"
  "M3|Luz cenicienta · disco lunar|23|33553|Bracketing C 1.0 Steps 3 Pictures|1|25600"
  "M4|Serie de corona rápida (plan B)|27|34081|Bracketing C 2.0 Steps 5 Pictures|1/40|8000"
  "M1|T1/T7 · diamante + perlas de Baily|1|32784|Continuous Hi+ Speed|1/8000|1600"
)

# Tras las ranuras, el propio modo M del dial se deja con los valores de
# T1/T7. No es un preset: es el estado vivo del modo manual, así que está
# disponible SIEMPRE, con búfer lleno o vacío. Es el respaldo del momento
# más crítico e irrepetible de toda la sesión.
#
# Va justo detrás de M1, que lleva estos mismos valores: al llegar aquí la
# cámara ya los tiene puestos y solo hay que girar el dial a M.
MODO_M_IDX=1
MODO_M_RAW=32784
MODO_M_LABEL="Continuous Hi+ Speed"
MODO_M_SHUTTER="1/8000"
MODO_M_ISO="1600"

# ─────────────────────────────────────────────────────────────────────

require_tty

head_ "1 · CONEXIÓN"
if ! timeout 30 gphoto2 --auto-detect 2>/dev/null | grep -q ILCE; then
  err "cámara no detectada — ¿USB Connection = PC Remote?"
  exit 1
fi
ok "cámara detectada"
# Recién conectada, o tras tocar el menú, devuelve 'Unknown value 0000'
timeout 45 gphoto2 --wait-event=4s >/dev/null 2>&1
ok "propiedades sincronizadas"
check_buffer
require_M

head_ "2 · AJUSTES COMUNES A TODAS LAS ETAPAS"
echo "  MR graba el estado completo, así que esto queda dentro de las 7 ranuras."
echo
set_verified f-number           "f/6.3"
set_verified imagequality       "RAW"
set_verified imagesize          "Large"
set_verified focusmode          "Manual"
set_verified whitebalance       "Daylight"
set_verified exposuremetermode  "Multi"
set_verified aspectratio        "3:2"
set_verified dro                "Off"

head_ "3 · VERIFICACIÓN"
echo "  solo lectura por PTP:"
# sensorcrop es de solo lectura por PTP: hay que cambiarlo en el menú. Y MR
# graba el estado completo, así que el que haya AHORA queda en las 7 ranuras.
_crop=$(get sensorcrop)
if [[ "$_crop" != "Off" && "$_crop" != "0" ]]; then
  ok "$(printf '%-18s %s' sensorcrop "$_crop")"
else
  warn "sensorcrop = '$_crop' — esta variante NECESITA el recorte APS-C."
  warn "Sin el, el RAW son 42 MP en vez de 18 y el bufer se bloquea antes."
  warn "Activalo en el menu ANTES de guardar las ranuras, o queda mal en las 7:"
  warn "  MENU -> camara1 -> APS-C/Super 35mm -> On"
  warn "(la exposicion no cambia con el recorte; lo que cambia es el encuadre)"
fi
echo
printf '  %sno expuestos por PTP — compruébalos tú en el menú:%s\n' "$C_DIM" "$C_OFF"
cat <<'EOF'
       Picture Profile       Off
       Creative Style        Neutral, contraste -3
       Pre-AF                Off
       AF con obturador      Off
       Long Exposure NR      Off
       zoom del lente        300 mm
       enfoque               manual al infinito, anillo con cinta
EOF
printf '\n  batería: %s\n' "$(get batterylevel)"

if (( FAILS )); then
  printf '\n  %s%d ajuste(s) comunes mal — corrígelos antes de seguir%s\n' "$C_ERR" "$FAILS" "$C_OFF"
  wait_enter "Continuar de todos modos (o Ctrl-C para salir)"
  FAILS=0
fi

# ── Las 7 ranuras ────────────────────────────────────────────────────

for p in "${PRESETS[@]}"; do
  IFS='|' read -r slot label midx mraw mlabel shutter iso <<< "$p"

  head_ "RANURA $slot — $label"
  printf '    %-14s %s\n    %-14s %s\n    %-14s %s\n' \
    "capturemode" "$mlabel" "shutterspeed" "$shutter" "iso" "$iso"

  echo
  require_M
  check_buffer
  set_capturemode "$midx" "$mraw" "$mlabel"
  set_verified shutterspeed "$shutter"
  set_verified iso          "$iso"

  echo
  printf '  %sestado actual:%s\n' "$C_DIM" "$C_OFF"
  for c in capturemode shutterspeed f-number iso expprogram; do
    printf '       %-14s %s\n' "$c" "$(get "$c")"
  done

  wait_enter "GUARDA AHORA en la cámara:  MENU → 📷1 → MR Memory → $slot → centro"
done

# ── El modo M del dial ───────────────────────────────────────────────

head_ "MODO M — respaldo de T1/T7"
cat <<'EOF'
  El modo M del dial NO es un preset: es el estado vivo del modo manual.
  Por eso está disponible aunque el búfer esté lleno, que es cuando M1-M4
  dejan de responder. Se deja cargado con los valores del anillo de
  diamante — el momento más crítico e irrepetible de la sesión.

  No hay que guardar nada: basta con dejar estos valores puestos en M.
EOF
printf '\n    %-14s %s\n    %-14s %s\n    %-14s %s\n' \
  "capturemode" "$MODO_M_LABEL" "shutterspeed" "$MODO_M_SHUTTER" "iso" "$MODO_M_ISO"

wait_enter "Gira el dial de modo a M (no a una posición numérica)"

echo
require_M
check_buffer
set_capturemode "$MODO_M_IDX" "$MODO_M_RAW" "$MODO_M_LABEL"
set_verified shutterspeed "$MODO_M_SHUTTER"
set_verified iso          "$MODO_M_ISO"

echo
printf '  %sestado final del modo M:%s\n' "$C_DIM" "$C_OFF"
for c in capturemode shutterspeed f-number iso expprogram; do
  printf '       %-14s %s\n' "$c" "$(get "$c")"
done
printf '\n  %sNO guardes esto en ninguna ranura: déjalo tal cual en M.%s\n' "$C_WARN" "$C_OFF"

head_ "FIN"
if (( FAILS )); then
  printf '  %s%d ajuste(s) no se aplicaron — revisa los ERROR de arriba%s\n\n' "$C_ERR" "$FAILS" "$C_OFF"
  exit 1
fi
cat <<EOF
  ${C_OK}Las 7 ranuras guardadas y el modo M cargado.${C_OFF}

  Durante la totalidad solo se usan  M · 1 · 2 · 3  — memoria interna,
  disponibles con el búfer lleno. M1, M2 y M4 quedan para antes, después
  o como respaldo, porque con fotogramas pendientes la cámara bloquea el
  acceso a la tarjeta y no las podrás recuperar.

  Verifica cada ranura: cambia algo a propósito, gira el dial y comprueba
  que vuelven los tres valores — sobre todo el modo de avance, que puede
  no recuperarse por vivir en el dial físico del hombro izquierdo.

  M1-M4 viven en la TARJETA DE LA RANURA 1. Manda las fotos a la ranura 2
  (Setup → Rec. Media Settings → Prioritize Rec. Media → Slot 2) y así
  podrás formatear sin perder los presets.

EOF
