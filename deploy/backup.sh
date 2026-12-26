#!/bin/sh
# Roda no serviço "backup": copia o banco a cada 6 horas e apaga as cópias antigas. À mão:
#   docker compose exec backup sh /backup.sh agora
#   docker compose run --rm --no-deps backup sh /backup.sh restaurar ARQUIVO   (antes, leia docs/RUNBOOK.md)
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
  # Só depois de uma cópia nova: se elas pararem de sair, as antigas ficam. Vai junto a que ficou
  # pela metade porque a máquina caiu.
  find /backups -name 'agendaia-*.dump*' -mtime "+$KEEP_DAYS" -delete
}

restore() {
  file="/backups/$1"
  if [ ! -f "$file" ]; then
    echo "não há $1 em deploy/backups" >&2
    return 1
  fi
  now=$(date -u +%Y%m%d%H%M%S)
  restored="${PGDATABASE}_nova_$now"
  previous="${PGDATABASE}_antes_$now"
  # Em um banco à parte: se a cópia estiver estragada ou o disco encher, o que havia nem percebe.
  createdb "$restored"
  # Os nomes trocam no fim, os dois ou nenhum. Com o site ou o worker no ar, o Postgres recusa.
  if ! pg_restore --dbname="$restored" --exit-on-error --single-transaction "$file" ||
    ! psql --dbname=postgres --quiet --set=ON_ERROR_STOP=1 --single-transaction \
      --command="ALTER DATABASE \"$PGDATABASE\" RENAME TO \"$previous\"" \
      --command="ALTER DATABASE \"$restored\" RENAME TO \"$PGDATABASE\""; then
    dropdb "$restored"
    echo "não restaurou, e nada mudou: o motivo está acima" >&2
    return 1
  fi
  echo "restaurada: $file"
  echo "o banco que havia ficou guardado com o nome $previous"
}

case "${1:-}" in
  agora) copy ;;
  restaurar) restore "${2:?informe o arquivo, ex.: agendaia-20270101T060000Z.dump}" ;;
  *)
    while true; do
      if copy; then
        sleep 21600
      else
        # Pode ser só o banco ainda subindo, depois de a máquina reiniciar.
        echo "a cópia do banco falhou: outra tentativa em 5 minutos" >&2
        sleep 300
      fi
    done
    ;;
esac
