#!/bin/sh
# Confere a instalação pelo lado de fora, em qualquer hospedagem. Só precisa do curl:
#   sh check.sh agenda.exemplo.com
# Rode no próprio servidor: o endereço de quem roda fica 15 minutos sem poder abrir convite.
set -u
domain="${1:?informe o domínio, ex.: sh check.sh agenda.exemplo.com}"
failures=0

passed() { echo "ok      $1"; }
failed() {
  echo "FALHOU  $1"
  failures=$((failures + 1))
}

if ! health=$(curl -sS --max-time 15 "https://$domain/health" 2>&1); then
  failed "o site não atendeu por https: $health"
  exit 1
fi
case "$health" in
  *'"status":"ok"'*) passed "o site atende por https, com banco, Redis e fila em ordem" ;;
  *) failed "o site atende, mas não está em ordem: $health" ;;
esac

case "$(curl -s -o /dev/null --max-time 15 -w '%{http_code} %{redirect_url}' "http://$domain/")" in
  30[1278]" https://"*) passed "quem chega por http vai para https" ;;
  *) failed "http://$domain não leva para https" ;;
esac

# O limite de convites é de 30 por endereço. Quem diz vir de um endereço novo a cada pedido tem que
# esbarrar nele do mesmo jeito.
for number in $(seq 31); do
  answer=$(curl -s --max-time 15 "https://$domain/api/auth/invite" \
    -H 'content-type: application/json' -H "x-forwarded-for: 203.0.113.$number" \
    -d '{"token":"0000000000000000000000000000000000000000000"}')
done
case "$answer" in
  *'"rate_limited"'*) passed "forjar o endereço não escapa dos limites" ;;
  *) failed "quem forja o endereço escapa dos limites: TRUSTED_PROXY_COUNT está alto demais" ;;
esac

for port in 3000 5432 6379; do
  # Se a conexão nem se completa, o tempo dela é zero.
  case "$(curl -s -o /dev/null --connect-timeout 3 --max-time 4 -w '%{time_connect}' "http://$domain:$port/")" in
    0 | 0.000000) passed "a porta $port está fechada para a internet" ;;
    *) failed "a porta $port está aberta para a internet: ela dá direto no sistema, sem o proxy" ;;
  esac
done

# Por último, porque o proxy passa a recusar este endereço por alguns segundos.
refused=$(curl -s --parallel --parallel-max 50 --max-time 30 -o /dev/null -w '%{http_code}\n' \
  "https://$domain/enxurrada-[1-600]" | grep -c '^429$')
if [ "$refused" -gt 0 ]; then
  passed "o proxy barra quem insiste sem parar ($refused de 600 pedidos)"
else
  failed "600 pedidos seguidos passaram: o proxy não limita por endereço"
fi

[ "$failures" -eq 0 ]
