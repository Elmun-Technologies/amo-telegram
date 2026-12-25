#!/bin/sh
# Bazani backup'dan tiklaydi: sh deploy/restore.sh backups/amo-....dump
# Hozirgi baza o'chiriladi. .env da backup olingan paytdagi DATA_ENCRYPTION_KEY turishi kerak.
set -eu
cd "$(dirname "$0")/.."
file=${1:?Ishlatish: sh deploy/restore.sh backups/FAYL.dump}
[ -s "$file" ] || { echo "Fayl topilmadi: $file" >&2; exit 1; }

printf "Hozirgi baza %s bilan almashtiriladi. Davom etish uchun HA deb yozing: " "$file"
read -r answer
[ "$answer" = HA ] || { echo "Bekor qilindi"; exit 1; }

db() { docker compose exec -T db "$@"; }

docker compose up -d --wait db
# Avval yoniga tiklanadi: fayl buzuq bo'lsa, hozirgi baza va servis tegilmay qoladi.
db dropdb -U amo --if-exists amo_restore
db createdb -U amo amo_restore
db pg_restore -U amo -d amo_restore --exit-on-error <"$file"
docker compose stop app backup
db dropdb -U amo --if-exists --force amo
db psql -U amo -d postgres -qc 'ALTER DATABASE amo_restore RENAME TO amo'
docker compose run --rm migrate
# Backup'dan keyingi javoblar bazada yo'q, lekin mijozga yetgan: ular qayta yuborilmasligi shart.
db psql -U amo -d amo -qc 'UPDATE tenants SET history_from = now()'
docker compose up -d
echo "Tiklandi. Servis ishlamagan paytda amoCRM'da yozilgan javoblar yuborilmagan, ularni tekshiring."
