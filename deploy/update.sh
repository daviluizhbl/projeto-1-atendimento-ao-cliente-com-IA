#!/bin/sh
# Põe no ar uma versão nova ou uma mudança no deploy/.env: git pull && sh update.sh
#
# A ordem é o que mantém o site no ar. Um `docker compose up -d` sozinho derruba a versão antiga
# antes de aplicar as migrations: se uma delas falhar, ninguém atende. Aqui, até a troca, qualquer
# erro interrompe tudo com a versão antiga ainda no ar.
set -eu
cd "$(dirname "$0")"

echo "1/6 construindo as imagens"
# Com --pull, vêm junto as correções de segurança do Node e do sistema das imagens.
docker compose build --pull
echo "2/6 conferindo as variáveis"
docker compose run --rm --no-deps web node check-env.mjs
echo "3/6 copiando o banco"
docker compose run --rm --no-deps backup sh /backup.sh agora
echo "4/6 aplicando as migrations"
docker compose run --rm admin
echo "5/6 trocando o site e o worker"
if ! docker compose up -d --no-deps --wait web worker; then
  echo "a versão nova não subiu. Para voltar: docs/DEPLOY.md, \"Voltar a uma versão anterior\"" >&2
  exit 1
fi
echo "6/6 conferindo o resto"
docker compose up -d --wait
# Estes dois leem um arquivo desta pasta, e só veem o novo quando recomeçam.
docker compose exec -T proxy cat /etc/traefik/proxy.yml | cmp -s - proxy.yml || docker compose restart proxy
docker compose exec -T backup cat /backup.sh | cmp -s - backup.sh || docker compose restart backup
echo "pronto"
