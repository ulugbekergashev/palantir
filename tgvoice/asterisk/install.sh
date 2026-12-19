#!/bin/bash
# Asterisk sozlamalarini WSL ichiga o'rnatadi (har o'zgartirishdan keyin qayta ishga tushiring):
#   wsl -d Palantir -u root -- bash /mnt/d/Projects/palantir/tgvoice/asterisk/install.sh
# Egasining SIP paroli Palantir'ning .env faylidan (SIP_OWNER_PASSWORD) olinadi — bu faylda saqlanmaydi.
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
ENV_FILE="$HERE/../../.env"
DEST=/etc/asterisk

password="$(grep -E '^SIP_OWNER_PASSWORD=' "$ENV_FILE" | tail -1 | cut -d= -f2- | tr -d '\r"'"'" || true)"
if [ -z "$password" ]; then
  echo "SIP_OWNER_PASSWORD .env da yo'q" >&2
  exit 1
fi

for f in pjsip.conf extensions.conf rtp.conf modules.conf; do
  [ -f "$DEST/$f.orig" ] || cp "$DEST/$f" "$DEST/$f.orig"   # Asterisk'ning asl namunasi bir marta saqlanadi
  install -m 644 "$HERE/$f" "$DEST/$f"
done

# Ovozli xabarlar (extensions.conf: custom/uzr — AI ham, administrator ham javob bermaganda). Fayl bo'lmasa — Asterisk jim o'tadi
if compgen -G "$HERE/sounds/*.wav" >/dev/null; then
  mkdir -p /usr/share/asterisk/sounds/custom
  install -m 644 "$HERE"/sounds/*.wav /usr/share/asterisk/sounds/custom/
fi

umask 027
printf '[egasi]\ntype=auth\nauth_type=userpass\nusername=egasi\npassword=%s\n' "$password" > "$DEST/pjsip_egasi.conf"
if [ -f "$HERE/pjsip_shahar.conf" ]; then
  install -m 640 "$HERE/pjsip_shahar.conf" "$DEST/pjsip_shahar.conf"
fi
# Administrator telefoni: parolni panel yozadi; hali yaratilmagan bo'lsa — hech kim bilmaydigan tasodifiy parol (ulanib bo'lmaydi)
if [ -f "$HERE/pjsip_admin.conf" ]; then
  install -m 640 "$HERE/pjsip_admin.conf" "$DEST/pjsip_admin.conf"
elif [ ! -f "$DEST/pjsip_admin.conf" ]; then
  printf '[admin]\ntype=auth\nauth_type=userpass\nusername=admin\npassword=%s\n' "$(head -c 24 /dev/urandom | base64 | tr -d '/+=')" > "$DEST/pjsip_admin.conf"
fi
# Kim javob beradi — Asterisk Palantir'dan so'raydi (extensions.conf, [kiruvchi]): manzil va ovozli agent kaliti. Panel yozgan fayl
# ustun (kalitni panel o'zi yaratadi, .env da bo'lmasligi mumkin); u hali yo'q bo'lsa (birinchi o'rnatish) — .env dan
if [ -f "$HERE/extensions_palantir.conf" ]; then
  install -m 640 "$HERE/extensions_palantir.conf" "$DEST/extensions_palantir.conf"
else
  key="$(grep -E '^VOICE_AGENT_KEY=' "$ENV_FILE" | tail -1 | cut -d= -f2- | tr -d '\r"'"'" || true)"
  port="$(grep -E '^PORT=' "$ENV_FILE" | tail -1 | cut -d= -f2- | tr -d '\r"'"'" || true)"
  printf '[globals]\nPALANTIR_URL=http://127.0.0.1:%s\nPALANTIR_KEY=%s\n' "${port:-3200}" "$key" > "$DEST/extensions_palantir.conf"
fi
chown asterisk:asterisk "$DEST"/pjsip_*.conf "$DEST/extensions_palantir.conf"
rm -f "$DEST/extensions_cerebro.conf" # eski nom: endi o'qilmaydi

# Kompyuter uxlab-uyg'onganda operator bilan TLS/TCP ulanish o'lik qoladi; Linux buni standart bo'yicha ~15 daqiqada payqaydi va
# shuncha vaqt raqam ro'yxatdan o'tmaydi (2026-12-19, Zadarma: 8:37 uyg'ondi → 8:52 qayta ulandi). 8 urinish — 1,5–2,5 daqiqa.
# WSL1 (Windows 10) ruxsat bermasa — jim o'tadi
if [ -d /etc/sysctl.d ]; then printf 'net.ipv4.tcp_retries2 = 8\n' > /etc/sysctl.d/90-palantir-telefon.conf; fi
sysctl -q -w net.ipv4.tcp_retries2=8 >/dev/null 2>&1 || true

# «reload» — qo'ng'iroqlarni uzmasdan qayta yuklash (panel shunday chaqiradi); argumentsiz — to'liq qayta ishga tushirish.
# systemd yo'q (WSL1 — Windows 10): Asterisk'ni sip_live.py yoqadi; bu yerda — to'g'ridan-to'g'ri
running() { asterisk -rx 'core show version' >/dev/null 2>&1; }
if [ "${1:-}" = "reload" ] && running; then
  asterisk -rx 'module reload res_pjsip.so' >/dev/null
  asterisk -rx 'dialplan reload' >/dev/null
elif [ -d /run/systemd/system ]; then
  systemctl restart asterisk
  sleep 2
else
  running && { asterisk -rx 'core stop now' >/dev/null 2>&1 || true; sleep 2; }
  /usr/sbin/asterisk
  sleep 3
fi
asterisk -rx 'pjsip show endpoints' | grep -E 'Endpoint:  (egasi|admin|shahar)' || true
echo "Asterisk sozlandi"
