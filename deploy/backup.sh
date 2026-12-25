#!/bin/sh
# Kunlik backup (Compose'dagi `backup` servisi). `backup.sh now`: darhol bitta backup.
# Xabar matnlari dump ichida ham shifrlangan, kaliti (.env dagi DATA_ENCRYPTION_KEY) unda yo'q.
set -eu
umask 077
DIR=/backups
KEEP_DAYS=${BACKUP_KEEP_DAYS:-14}

backup() {
  file="$DIR/amo-$(date -u +%Y%m%d-%H%M%S).dump"
  # Navbat (pgboss) olinmaydi: tiklanganda eski ishlar qayta bajarilib, mijozga takror xabar ketardi.
  if pg_dump --format=custom --exclude-schema=pgboss --file="$file.tmp" && mv "$file.tmp" "$file"; then
    echo "Backup tayyor: $(basename "$file")"
    # Eskisi faqat yangisi olingandan keyin o'chiriladi.
    find "$DIR" -name 'amo-*.dump' -mtime "+$((KEEP_DAYS - 1))" -delete
  else
    rm -f "$file.tmp"
    echo 'Backup olinmadi' >&2
    return 1
  fi
}

if [ "${1:-}" = now ]; then
  backup
  exit
fi

trap 'exit 0' TERM INT
rm -f "$DIR"/*.tmp
while :; do
  # Qayta ishga tushganda ortiqcha backup olinmaydi. Xato bo'lsa, 10 daqiqadan keyin takrorlanadi.
  [ -n "$(find "$DIR" -name 'amo-*.dump' -mmin -1380)" ] || backup || true
  sleep 600 &
  wait $!
done
