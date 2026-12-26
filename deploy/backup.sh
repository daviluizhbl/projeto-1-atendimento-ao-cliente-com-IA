#!/bin/sh
# Roda no serviço "backup": copia o banco a cada 6 horas e apaga as cópias antigas. À mão:
#   docker compose exec backup sh /backup.sh agora
#   docker compose run --rm backup sh /backup.sh restaurar ARQUIVO   (passo a passo: docs/RUNBOOK.md)
set -eu
umask 077

copy() {
  file="/backups/agendaia-$(date -u +%Y%m%dT%H%M%SZ).dump"
  # O nome definitivo só aparece no fim: cópia pela metade nunca se passa por inteira.
  if ! pg_dump --format=custom --file="$file.parcial"; then
    rm -f "$file.parcial"
    return 1
  fi
  mv "$file.parcial" "$file"
  echo "cópia pronta: $file"
  # Só depois de uma cópia nova: se elas pararem de sair, as antigas ficam.
  find /backups -name 'agendaia-*.dump' -mtime "+$KEEP_DAYS" -delete
}

restore() {
  file="/backups/$1"
  if [ ! -f "$file" ]; then
    echo "não há $1 em deploy/backups" >&2
    return 1
  fi
  previous="${PGDATABASE}_antes_$(date -u +%Y%m%d%H%M%S)"
  # Troca o nome em vez de apagar: se a cópia não prestar, o que havia continua guardado. Com o
  # site ou o worker no ar, o Postgres recusa, e nada muda.
  psql --dbname=postgres --set=ON_ERROR_STOP=1 --quiet \
    --command="ALTER DATABASE \"$PGDATABASE\" RENAME TO \"$previous\"" \
    --command="CREATE DATABASE \"$PGDATABASE\""
  pg_restore --dbname="$PGDATABASE" --exit-on-error --single-transaction "$file"
  echo "restaurada: $file"
  echo "o banco que havia ficou guardado com o nome $previous"
}

case "${1:-}" in
  agora) copy ;;
  restaurar) restore "${2:?informe o arquivo, ex.: agendaia-20270101T060000Z.dump}" ;;
  *)
    while true; do
      copy || echo "a cópia do banco falhou" >&2
      sleep 21600
    done
    ;;
esac
