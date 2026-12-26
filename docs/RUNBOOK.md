# Quando algo para

Para quem cuida do servidor. Os comandos rodam nele, dentro da pasta `deploy/`.

**Enquanto você investiga, a agenda está segura.** Marcar, remarcar e cancelar pelo painel só dependem do site e do banco. Com a IA, o WhatsApp, a fila ou o Redis fora do ar, ele continua, e o que falta enviar espera no banco.

## Comece por aqui

```bash
curl -s https://SEU-DOMINIO/health
docker compose ps -a
docker compose logs --since 30m web worker | grep -E '"level":"(warn|error)"'
```

| O que aparece | Vá para |
| --- | --- |
| Nada, erro 502 ou aviso de certificado | [O site não abre](#o-site-não-abre) |
| `"database":"down"` | [O site não abre](#o-site-não-abre) |
| `"queue":"down"` ou `"redis":"down"` | [A fila parou](#a-fila-parou) |
| `"status":"ok"`, mas as telas dão erro desde a última atualização | [Voltar a uma versão anterior](DEPLOY.md#voltar-a-uma-versão-anterior) |
| `"status":"ok"`, mas o robô só mostra o menu | [A IA caiu](#a-ia-caiu) |
| `"status":"ok"`, mas mensagens não chegam | [O WhatsApp está fora do ar](#o-whatsapp-está-fora-do-ar) |
| Dois clientes chegaram na mesma hora | [Dois clientes no mesmo horário](#dois-clientes-no-mesmo-horário) |
| `backup` em `(unhealthy)` | [As cópias do banco pararam](#as-cópias-do-banco-pararam) |

No `ps -a`, todos ficam `Up`, e quase todos também `(healthy)`. O `admin` é a exceção: ele faz o trabalho e sai, com `Exited (0)`.

**Consultas ao banco.** As deste guia só leem. Abra o banco com o primeiro comando e cole o segundo, para ver as horas de Brasília. Se o negócio for de outro fuso, troque-o:

```bash
docker compose exec postgres psql -U agendaia_owner agendaia
```

```sql
SET TIME ZONE 'America/Sao_Paulo';
```

Nunca corrija um agendamento por SQL: a mudança não travaria a agenda, não avisaria o cliente e não ficaria no histórico. Corrija pelo painel.

## A IA caiu

**O que se percebe.** O robô responde com o menu ao que antes entendia, e mais conversas esperam pela equipe. Ninguém fica sem resposta.

**Confirme** o que aconteceu com as chamadas da última hora:

```sql
SELECT status, error_code, count(*) AS chamadas, max(created_at) AS ultima
FROM ai_runs
WHERE created_at > now() - interval '1 hour'
GROUP BY status, error_code
ORDER BY chamadas DESC;
```

| O que apareceu | Quer dizer | O que fazer |
| --- | --- | --- |
| `http_401` ou `http_403` | A chave está errada, foi revogada ou não tem permissão | Crie outra no provedor, troque em `deploy/.env` e rode `sh update.sh` |
| `http_400`, `http_402` ou `http_429`, em todas | Acabou o crédito, ou o gasto chegou ao limite que você definiu | Confira a cobrança e os limites no painel do provedor |
| `http_429`, em algumas | Pedidos demais ao mesmo tempo | Nada: a próxima tentativa costuma passar. Se for frequente, peça um limite maior ao provedor |
| `http_400`, em todas, desde que o modelo mudou | O modelo não aceita [o que o sistema pede](WHATSAPP.md#5-ia) | Escolha outro e [avalie-o](../evals/README.md) antes de ligar |
| `http_404` | O modelo de `AI_MODEL` não existe mais | O mesmo |
| `http_5…`, `connection` ou `timeout` | O provedor está fora do ar ou lento | Espere. Veja [Anthropic](https://status.claude.com) ou [OpenAI](https://status.openai.com) |
| `invalid_output` | A IA respondeu fora do formato, e a conversa foi para a equipe | Se começou de repente, o modelo mudou: avalie de novo |
| Nenhuma linha | Ninguém a chamou | Veja se ela está ligada, em Configurações, Situação |

**Se for demorar,** desligue-a. Depois de cinco falhas seguidas, o worker já deixa de chamá-la por um minuto, mas a cada volta alguém ainda espera até 30 segundos pelo menu. Em `deploy/.env`, ponha `AI_PROVIDER=off` e rode:

```bash
sh update.sh
```

**Depois que voltar,** religue do mesmo jeito. As conversas que foram para a equipe ficam com ela até alguém tocar em "Devolver ao robô", em Atendimentos.

## A fila parou

**O que se percebe.** O robô não responde, e lembretes não saem. Em Configurações, Situação, "Envios automáticos" diz que estão atrasados. Nada se perde.

**Confirme** se os dois estão de pé e o que está esperando:

```bash
docker compose ps worker redis
docker compose logs --since 30m worker
```

```sql
SELECT type, last_error AS erro, count(*) AS quantos, max(attempts) AS tentativas,
       min(created_at) AS desde
FROM outbox_events
WHERE status IN ('pending', 'processing')
  AND (available_at < now() - interval '1 minute' OR last_error IS NOT NULL)
GROUP BY type, last_error
ORDER BY desde;
```

**Com `erro` preenchido,** o worker trabalha, e o que falha é aquele envio: a tabela de [O WhatsApp está fora do ar](#o-whatsapp-está-fora-do-ar) diz o motivo. **Com `erro` vazio,** ninguém está pegando a fila. Resolva nesta ordem, conferindo o `/health` a cada passo:

1. Reinicie o que não estiver `(healthy)`. Pode reiniciar os dois sem medo: a fila de verdade está no banco, e o que ficou pela metade é retomado em até um minuto.

   ```bash
   docker compose restart worker
   docker compose restart redis
   ```

2. A contagem cai, mas devagar? Ponha mais um worker até ela zerar. O próximo `sh update.sh` volta a um só.

   ```bash
   docker compose up -d --no-deps --scale worker=2 worker
   ```

**Depois,** o que atrasou sai sozinho, menos o lembrete de horário que já passou. O robô responde só agora a quem escreveu durante a parada: peça à equipe que olhe Atendimentos.

## Mensagens que o sistema desistiu de enviar

Também chamadas de fila morta, ou DLQ. Um envio que falha é repetido 12 vezes, em cerca de uma hora. Quando nem assim sai, ou quando insistir não adianta, ele é abandonado: não se perde, mas só volta se alguém mandar. O `/health` não mostra isso. Cada negócio vê o que é seu em Configurações, Situação, com um aviso no menu.

**Veja** o de todos os negócios, com o motivo na coluna `lastError`. Os códigos estão em [WHATSAPP](WHATSAPP.md#6-conferir):

```bash
docker compose run --rm admin npm run outbox:dead
```

**Resolva a causa primeiro.** Depois devolva à fila alguns, pelo ID, ou todos:

```bash
docker compose run --rm admin npm run outbox:dead -- ID-DO-EVENTO OUTRO-ID
docker compose run --rm admin npm run outbox:dead -- --all
```

Devolver tudo é seguro: antes de enviar, o worker confere de novo se ainda faz sentido. Lembrete de ontem não sai, nem resposta de uma conversa que já seguiu.

**Depois,** peça à equipe que olhe Atendimentos. Quando uma resposta do robô é abandonada, ele se cala naquela conversa e a deixa esperando por uma pessoa.

## O WhatsApp está fora do ar

**O que se percebe.** Clientes escrevem e não têm resposta, ou lembretes e códigos não chegam.

**1. As mensagens não saem?** Esta consulta mostra o que falhou. Em `pending`, o sistema ainda vai tentar, por cerca de uma hora; em `dead`, desistiu:

```sql
SELECT last_error AS erro, status, count(*) AS quantos, max(attempts) AS tentativas,
       min(created_at) AS desde
FROM outbox_events
WHERE last_error IS NOT NULL AND dismissed_at IS NULL
GROUP BY last_error, status
ORDER BY quantos DESC;
```

| `erro` | O que é |
| --- | --- |
| `meta_190` | O token venceu ou foi revogado: gere outro ([WHATSAPP](WHATSAPP.md#1-variáveis-de-ambiente)) |
| `meta_131042` | A forma de pagamento da conta falhou |
| `meta_131031` | A Meta restringiu a conta: veja o motivo no Gerenciador do WhatsApp |
| `messaging_unavailable` | Falta `WHATSAPP_ACCESS_TOKEN` em `deploy/.env` |
| `http_5…`, `TimeoutError` ou `TypeError` | A Meta não respondeu. Se a [situação dela](https://metastatus.com/whatsapp-business-api) disser que há um problema, só resta esperar |
| Outro `meta_…` | Os mais comuns estão em [WHATSAPP](WHATSAPP.md#6-conferir) |
| Qualquer outro nome | É defeito do sistema: chame quem programa, com o que disser `docker compose logs --since 30m worker` |

**2. As mensagens não entram?** Procure no log do site:

```bash
docker compose logs --since 30m web | grep -E 'not_from_meta|webhook'
```

| O que aparece | O que fazer |
| --- | --- |
| `not_from_meta` | `WHATSAPP_APP_SECRET` não é a chave secreta deste app. Copie-a de novo para `deploy/.env` e rode `sh update.sh` |
| "webhook de um número que não atende ninguém" | O número foi desligado no painel ou trocado: [registre o certo](WHATSAPP.md#3-ligar-o-número-ao-negócio). **O que os clientes escreveram enquanto isso não volta:** avise o negócio |
| Nada | A Meta não alcança o site: confira a [situação dela](https://metastatus.com/whatsapp-business-api) e o endereço do webhook no painel do app |

**Enquanto durar,** avise os negócios:

- O painel e a agenda funcionam. Quem vem hoje está em Hoje, e os telefones, em Clientes.
- Na página pública, só marca quem já confirmou o celular há menos de uma hora: o código vai pelo WhatsApp. Os outros precisam ligar.

**Depois que voltar:**

1. O que os clientes escreveram chega sozinho: a Meta repete por até sete dias o que não conseguiu entregar.
2. O que estava em `pending` sai em até dez minutos. O que estava em `dead`, devolva à fila com `outbox:dead -- --all`.
3. As conversas que ficaram sem resposta esperam pela equipe, em Atendimentos.

## Dois clientes no mesmo horário

O banco recusa dois atendimentos ao mesmo tempo com o mesmo profissional, venham de onde vierem. Quase sempre a explicação é outra. Resolva primeiro com quem está na frente, remarcando um dos dois pelo painel, e só depois procure a causa.

**1. O sistema errou?** Esta consulta procura atendimentos sobrepostos em todos os negócios. O certo é não voltar nenhuma linha:

```sql
SELECT t.slug, p.name AS profissional, a.id AS um, a.starts_at AS comeca,
       b.id AS outro, b.starts_at AS outro_comeca
FROM appointments a
JOIN appointments b ON b.professional_id = a.professional_id AND b.id > a.id
  AND tstzrange(b.blocked_from, b.blocked_until) && tstzrange(a.blocked_from, a.blocked_until)
JOIN professionals p ON p.id = a.professional_id
JOIN tenants t ON t.id = a.tenant_id
WHERE a.status IN ('pending_confirmation', 'confirmed', 'completed')
  AND b.status IN ('pending_confirmation', 'confirmed', 'completed')
ORDER BY a.starts_at;
```

E esta confere se a proteção está no lugar. O certo é voltar uma linha, com `EXCLUDE USING gist`:

```sql
SELECT pg_get_constraintdef(oid) AS protecao
FROM pg_constraint WHERE conname = 'appointments_no_double_booking';
```

**A primeira voltou alguma linha, ou a segunda não voltou nenhuma?** É defeito grave, mas dá para consertar sem tirar os outros negócios do ar:

1. Guarde a prova, com uma cópia do banco: `docker compose exec backup sh /backup.sh agora`.
2. Pelo painel do negócio, remarque um de cada par que a primeira consulta mostrou.
3. Se faltava a proteção, recrie-a. O banco recusa enquanto houver um par sobreposto:

   ```sql
   ALTER TABLE appointments
     ADD CONSTRAINT appointments_no_double_booking
     EXCLUDE USING gist (
       professional_id WITH =,
       tstzrange(blocked_from, blocked_until, '[)') WITH &&
     )
     WHERE (status IN ('pending_confirmation', 'confirmed', 'completed'));
   ```

4. Chame quem programa, para descobrir quem a tirou. Se outro par aparecer com ela no lugar, pare tudo com `docker compose stop web worker`, sabendo que o painel para em todos os negócios. Para religar, `docker compose start web worker`.

**2. Está tudo certo no sistema?** Veja o dia inteiro do negócio, com o que foi cancelado. Troque o endereço do negócio e a data:

```sql
SELECT p.name AS profissional, a.starts_at, a.ends_at, a.status, a.source AS veio_de,
       a.created_at AS marcado_em, a.id
FROM appointments a
JOIN professionals p ON p.id = a.professional_id
JOIN tenants t ON t.id = a.tenant_id
WHERE t.slug = 'barbearia-do-largo'
  AND (a.starts_at AT TIME ZONE t.timezone)::date = '2027-01-15'
ORDER BY p.name, a.starts_at;
```

| O que aparece | O que houve |
| --- | --- |
| Os dois, com profissionais diferentes | Cada um tinha o seu horário. Se os dois nomes são a mesma pessoa cadastrada duas vezes, desative um deles em Profissionais |
| Um está `cancelled`, `rescheduled` ou `no_show` | O horário foi liberado, e outra pessoa o pegou. O histórico, abaixo, diz quem mudou. Veja na conversa se o aviso chegou |
| Um está `completed` e terminou antes da hora | A equipe concluiu mais cedo, e o que sobrou do horário voltou para a agenda |
| Um deles não aparece | Foi marcado fora do sistema: no papel, por telefone ou no WhatsApp pessoal de alguém |
| A hora não é a que o cliente diz | Leia a conversa: o resumo que ele aceitou com "sim" está lá |

**3. O histórico de um agendamento,** com o ID que a consulta anterior mostrou:

```sql
SELECT created_at, action, actor_type AS quem, before AS antes, after AS depois
FROM audit_logs
WHERE entity_type = 'appointment' AND entity_id = '019b0000-0000-7000-8000-000000000000'
ORDER BY created_at;
```

Remarcar cria outro agendamento: `rescheduledFromId`, no histórico do novo, aponta para o antigo.

## O site não abre

```bash
docker compose ps -a
docker compose logs --tail 30 web
df -h /
```

| O que aparece | O que fazer |
| --- | --- |
| `web` reiniciando, com "Variáveis de ambiente inválidas" no log | Corrija em `deploy/.env` o que ele aponta e rode `sh update.sh` |
| `web` reiniciando ou `(unhealthy)` desde a última atualização, por outro motivo | [Volte a uma versão anterior](DEPLOY.md#voltar-a-uma-versão-anterior) |
| `web` em `Created` e `admin` em `Exited (1)` | Uma migration falhou, e alguém usou `docker compose up` em vez do `update.sh`. Ponha a versão anterior no ar, com os três comandos abaixo, e siga para [A atualização parou na migration](#a-atualização-parou-na-migration) |
| `postgres` fora ou `(unhealthy)` | Leia `docker compose logs --tail 50 postgres`. Se for falta de espaço, veja a linha do disco. Se não, `docker compose restart postgres`: o site volta sozinho em segundos. Se nem assim ele subir, os arquivos do banco se estragaram: [restaure a última cópia em um servidor novo](#restaurar-uma-cópia-do-banco) |
| `df` com 100% de uso | `docker image prune -f` e `docker builder prune -f` apagam só o que sobrou de versões antigas. Se não bastar, leve cópias antigas de `deploy/backups` para fora do servidor |
| Todos `(healthy)`, mas de fora não abre | É o caminho até o servidor: confira o DNS do domínio e se as portas 80 e 443 estão abertas |
| O navegador reclama do certificado | Procure o motivo com `docker compose logs proxy`. Costuma ser DNS apontando para outro lugar, porta 443 fechada ou o [limite semanal](https://letsencrypt.org/docs/rate-limits/) da Let's Encrypt |
| Nem o servidor responde | Reinicie-o pelo painel da hospedagem. A pilha volta sozinha em menos de um minuto |

A versão anterior, sem passar pelas migrations (qual é ela: [DEPLOY](DEPLOY.md#voltar-a-uma-versão-anterior)):

```bash
git checkout VERSÃO
docker compose build
docker compose up -d --no-deps --wait web worker
```

Enquanto o site está fora, os avisos do WhatsApp não se perdem: a Meta os repete.

## A atualização parou na migration

O `update.sh` parou no passo 4, e a versão antiga continua no ar. O motivo está nas últimas linhas dele. Se elas só disserem `current transaction is aborted`, o motivo verdadeiro está no log do banco:

```bash
docker compose logs --since 15m postgres | grep ERROR
```

Tentar de novo não adianta: o banco anotou a falha e recusa qualquer migration até alguém dizer que ela foi resolvida. Não rode `docker compose up` até lá: ele tiraria o site do ar.

1. **Veja se ela deixou algo pela metade.** Abra `prisma/migrations/NOME-DA-MIGRATION/migration.sql`. Se começa com `BEGIN` e termina com `COMMIT`, nada ficou no banco: siga. Sem os dois, o que veio antes do erro ficou: [volte à cópia](#restaurar-uma-cópia-do-banco) que o passo 3 acabou de fazer, em vez dos passos 2 e 3 daqui.
2. **Avise o banco** de que nada ficou:

   ```bash
   docker compose run --rm admin npx prisma migrate resolve --rolled-back NOME-DA-MIGRATION
   ```

3. **[Volte à versão anterior](DEPLOY.md#voltar-a-uma-versão-anterior).** É a que está no ar, e assim nada tenta a migration de novo por engano.
4. **Com a migration corrigida,** atualize: `git checkout main`, `git pull` e `sh update.sh`.

## Restaurar uma cópia do banco

Só quando o banco se perdeu ou foi estragado. **O que aconteceu depois da cópia some:** agendamentos, conversas e cadastros. As cópias saem a cada seis horas.

**Se foi uma migration que falhou,** antes volte o código à versão anterior, com `git checkout VERSÃO` ([qual é ela](DEPLOY.md#voltar-a-uma-versão-anterior)). Senão o último comando a aplica de novo.

```bash
ls -lh backups/
docker compose stop web worker
docker compose run --rm --no-deps backup sh /backup.sh restaurar agendaia-20270101T060000Z.dump
docker compose up -d --build --wait
```

- **O banco de antes não é apagado.** Ele troca de nome, para `agendaia_antes_` e a data, e o comando diz qual. Dá para consultá-lo em busca do que a cópia não tem: `docker compose exec postgres psql -U agendaia_owner NOME`. Quando não precisar mais, `docker compose exec postgres dropdb -U agendaia_owner NOME`.
- **Se o comando disser "não restaurou",** nada mudou: o motivo está logo acima. Tente a cópia anterior. O último comando religa o site com o banco que havia.
- **Em um servidor novo,** [instale](DEPLOY.md#instalar) até preencher o `.env` e ponha a cópia em `deploy/backups/`. No lugar do `up` da instalação, rode `docker compose run --rm admin`, que prepara o banco, e os dois últimos comandos daqui. As senhas do banco podem ser outras.
- **Avise os negócios** de quando é a cópia, para conferirem o que foi marcado depois. A conversa no WhatsApp de cada cliente mostra o que ele confirmou.
- **Quem pediu para ser apagado depois da cópia volta** com ela: apague de novo, em Clientes.
- Um lembrete que saiu depois da cópia pode sair outra vez.

## As cópias do banco pararam

O `docker compose ps` mostra `backup` como `(unhealthy)`: a última tem mais de sete horas. O resto funciona, e por isso o `/health` não acusa.

```bash
docker compose logs --tail 20 backup
df -h /
```

Quase sempre é o disco cheio: libere espaço, como em [O site não abre](#o-site-não-abre). Ele tenta de novo a cada cinco minutos. Para não esperar, `docker compose exec backup sh /backup.sh agora`.

## Uma senha ou chave vazou

Troque primeiro, investigue depois. As senhas e chaves do sistema ficam em `deploy/.env`.

| O que vazou | Como trocar |
| --- | --- |
| Chave da IA, token ou chave secreta da Meta | Revogue no painel de quem a deu, ponha a nova em `deploy/.env` e rode `sh update.sh` |
| `DB_APP_PASSWORD` | Gere outra com `openssl rand -hex 32`, ponha em `deploy/.env` e rode `sh update.sh` |
| `DB_OWNER_PASSWORD` | Gere outra e troque antes no banco: `docker compose exec postgres psql -U agendaia_owner agendaia -c "ALTER ROLE agendaia_owner PASSWORD 'A-NOVA'"`. Depois, em `deploy/.env`, e rode `sh update.sh` |
| A senha de alguém do painel | Gere um link de senha nova, com o comando abaixo, e mande só à pessoa. Quando ela criar outra, a antiga deixa de valer, e quem estava com a conta aberta sai. Se ela não puder fazer isso já, tire o acesso em Configurações, Equipe, e devolva depois. Só não dá para tirar o do único dono |
| O link do convite do dono | Se ninguém o usou, repita o [`business:create`](DEPLOY.md#o-primeiro-negócio): só o link novo vale. Se alguém já entrou por ele, a conta está no e-mail do dono: gere o link de senha nova, como na linha de cima |
| Não sei o quê | Troque tudo, uma linha por vez, e derrube todas as sessões do painel: `docker compose exec postgres psql -U agendaia_owner agendaia -c "DELETE FROM sessions"` |

```bash
docker compose run --rm admin npm run password:link -- E-MAIL-DA-CONTA
```

O link vence em uma hora. **Confirme antes com quem está falando,** por um contato que você já tinha: quem o abre entra no lugar da pessoa. Serve também para o dono que esqueceu a senha, enquanto não houver provedor de e-mail.

**Se alguém entrou no servidor,** não troque nada dentro dele: quem está lá lê as senhas novas.

1. Revogue a chave da IA, o token e a chave secreta da Meta no painel de quem os deu.
2. Suba [um servidor novo](#restaurar-uma-cópia-do-banco), com senhas geradas nele e uma cópia do banco de antes da invasão. Derrube as sessões, com o comando da última linha da tabela.
3. Aponte o domínio para ele. Desligue o antigo sem apagar: é a prova do que houve.

**Se dados de clientes vazaram,** o que inclui uma cópia do banco, avise no mesmo dia os negócios atingidos e procure um advogado. Quando há risco ou dano relevante, a LGPD manda cada negócio comunicar a ANPD e as pessoas, em geral em três dias úteis. O caminho está no [site da ANPD](https://www.gov.br/anpd/pt-br/canais_atendimento/agente-de-tratamento/comunicado-de-incidente-de-seguranca-cis).
