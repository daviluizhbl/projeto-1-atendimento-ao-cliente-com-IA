# Pôr no ar

Um servidor Linux com Docker roda tudo: site, worker, Postgres, Redis, certificado HTTPS e cópias do banco. Os arquivos estão em [`deploy/`](../deploy). O que conferir antes do primeiro cliente está em [GO_LIVE](GO_LIVE.md), e o que fazer quando algo para, em [RUNBOOK](RUNBOOK.md).

> **Ainda não rodou em um servidor de verdade.** Esta pilha subiu do zero, foi atualizada, quebrada de propósito e restaurada em uma máquina de testes, com certificado de uma autoridade de mentira. O que foi medido está em [PROGRESS](PROGRESS.md).

## O que sobe

```
Internet ──► proxy ──► web ──────┬──► postgres ◄── backup, a cada 6 horas
             80, 443   worker ───┤        ▲
                                 └──► redis   admin: migrations e comandos
```

| Serviço | O que faz | Está bem quando |
| --- | --- | --- |
| `proxy` | Certificado, HTTPS e limite de pedidos por endereço ([`proxy.yml`](../deploy/proxy.yml)) | O `/health` abre de fora: ele passa por aqui |
| `web` | Painel, página pública, API e webhook | `/health` responde 200 |
| `worker` | Conversas, lembretes, lista de espera e limpeza | Olhou a fila há menos de um minuto |
| `postgres` | Guarda tudo o que importa | Aceita conexão |
| `redis` | Acelera a fila e conta os limites. Pode se perder | Responde |
| `backup` | Copia o banco | A última cópia tem menos de 7 horas |
| `admin` | Aplica as migrations e sai. Roda também os comandos da plataforma | Saiu com `0` |

O Docker reinicia sozinho o que morre, e tudo quando o servidor religa. O que ele não faz é reiniciar o que está de pé, mas com problema: esse aparece como `(unhealthy)` em `docker compose ps` e pede uma pessoa.

## Do que o servidor precisa

- **Linux de 64 bits, Git e [Docker](https://docs.docker.com/engine/install/) 28 ou mais novo,** com o Compose que vem junto. Nas versões anteriores, outras máquinas da mesma rede [alcançam a porta interna do site](https://docs.docker.com/engine/network/port-publishing/) sem passar pelo proxy.
- **2 processadores, 4 GB de memória e 40 GB de disco,** para começar. Parada, a pilha usa cerca de 650 MB; montar uma versão nova pede mais 1,6 GB por alguns minutos.
- **Um domínio apontando para ele** (registro A e, se ele tiver IPv6, AAAA) antes de instalar. É assim que a Let's Encrypt confere que o endereço é seu.
- **Portas 80 e 443 abertas para todos,** a do SSH só para você, e nenhuma outra.
- **Relógio sincronizado.** `timedatectl` deve dizer `System clock synchronized: yes`. É o relógio que diz se um "sim" veio depois do resumo.

## Instalar

```bash
git clone ENDEREÇO-DESTE-REPOSITÓRIO agendaia
cd agendaia/deploy
cp .env.example .env
chmod 600 .env
nano .env
docker compose up -d --build --wait
sh check.sh SEU-DOMÍNIO
```

- **No `.env`,** preencha `DOMAIN` e as duas senhas do banco. WhatsApp e IA podem esperar.
- **O `up`** leva alguns minutos na primeira vez e só termina quando tudo está de pé.
- **O [`check.sh`](../deploy/check.sh)** olha a instalação de fora, como um visitante: HTTPS, portas fechadas, limite de pedidos e se alguém consegue forjar o próprio endereço. Todas as linhas precisam dizer `ok`.

**O navegador reclama do certificado?** Procure o motivo com `docker compose logs proxy`. Quase sempre é o domínio ainda sem apontar para o servidor ou a porta 443 fechada. A Let's Encrypt emite [no máximo cinco certificados iguais por semana](https://letsencrypt.org/docs/rate-limits/): para tentar à vontade, use antes o ambiente de testes dela, com `ACME_CA_SERVER`.

### O primeiro negócio

```bash
docker compose run --rm admin npm run business:create -- barbearia-do-largo "Barbearia do Largo" dona@exemplo.com
```

São o final do link público, o nome e o e-mail do dono. O comando mostra um link que serve uma vez e vence em 7 dias: mande-o só ao dono, que escolhe a senha e entra. Enquanto ele não entrar, repetir o comando corrige o nome e o e-mail, e só o link novo vale. O que o dono faz em seguida está em [GO_LIVE](GO_LIVE.md#6-cada-negócio-novo).

## Variáveis de ambiente

Ficam em `deploy/.env`, que o Git ignora. **Mudou alguma? Rode `sh update.sh`:** ele confere os valores antes de trocar o que está no ar.

| Variável | Padrão | O que é |
| --- | --- | --- |
| `DOMAIN` | obrigatória | O endereço do site, sem `https://` |
| `DB_OWNER_PASSWORD` | obrigatória | Senha do dono do banco. Só as migrations, os comandos da plataforma e as cópias a usam |
| `DB_APP_PASSWORD` | obrigatória | Senha do usuário com que o site e o worker entram no banco, sem privilégio próprio. Diferente da outra |
| `WHATSAPP_APP_SECRET` | em branco | Chave secreta do app na Meta. Confere que cada aviso veio dela; sem isto, nada entra |
| `WHATSAPP_VERIFY_TOKEN` | em branco | Texto que você inventa, com 16 caracteres ou mais, e repete na configuração do webhook |
| `WHATSAPP_ACCESS_TOKEN` | em branco | Token que envia as mensagens. Sem ele, nada sai |
| `WHATSAPP_API_VERSION` | `v27.0` | Versão da API da Meta para a qual o código foi escrito |
| `AI_PROVIDER` | `off` | `anthropic` ou `openai`. Com `off`, o cliente é atendido pelo menu |
| `AI_MODEL` | em branco | O ID do modelo. Obrigatória com a IA ligada |
| `ANTHROPIC_API_KEY` | em branco | Chave da Anthropic. Obrigatória com `anthropic` |
| `OPENAI_API_KEY` | em branco | Chave da OpenAI. Obrigatória com `openai` |
| `AI_INPUT_PRICE_PER_MTOK` | em branco | Preço de entrada do modelo, em dólares por milhão de tokens. Serve para estimar o custo |
| `AI_OUTPUT_PRICE_PER_MTOK` | em branco | O mesmo, para a saída |
| `AI_PROMPT_VERSION` | `v1` | Versão das instruções da IA. Só há uma |
| `EMAIL_PROVIDER` | `off` | Só `off`, por enquanto: falta escolher um provedor ([decisão 55](DECISIONS.md)). Até lá, convite e senha nova não saem, e as telas dizem isso |
| `TRUSTED_PROXY_COUNT` | `1` | Quantos proxies há na frente do site. Errado, ele falha calado: para menos, um visitante tranca o login de todos; para mais, qualquer um forja o próprio endereço |
| `LOG_LEVEL` | `info` | `debug` conta mais; `warn` e `error`, menos |
| `BACKUP_KEEP_DAYS` | `14` | Por quantos dias guardar cada cópia do banco |
| `ACME_CA_SERVER` | a da Let's Encrypt | Quem emite o certificado. O endereço do ambiente de testes está em `.env.example` |

O `docker-compose.yml` monta outras quatro com elas. Só quem usa [outra hospedagem](#em-outra-hospedagem) as preenche à mão:

| Variável | Quem recebe | O que é |
| --- | --- | --- |
| `APP_URL` | site, worker e `admin` | O endereço com `https://`. Vai nos links de convite e de senha nova, e o site recusa gravações vindas de outro endereço |
| `DATABASE_URL` | site, worker e `admin` | O banco, com o usuário sem privilégio |
| `DATABASE_ADMIN_URL` | só `admin` | O banco, com o dono dele. Nunca no site nem no worker |
| `REDIS_URL` | site e worker | O Redis. Aceita `rediss://` |

A imagem já traz `NODE_ENV`, `HOSTNAME`, `PORT` (3000) e `KEEP_ALIVE_TIMEOUT` (100 segundos, mais que a espera do proxy). Na construção, `APP_VERSION` só interessa a quem monta a mesma versão em mais de um lugar: precisa ser igual em todos. Variável faltando ou errada impede o processo de subir, e o log diz qual é.

## Atualizar

```bash
git pull
sh update.sh
```

O [`update.sh`](../deploy/update.sh) monta a versão nova, confere as variáveis, copia o banco, aplica as migrations e só então troca o site e o worker. **Se algo falhar antes da troca, ele para, e a versão antiga continua atendendo.** Não use `docker compose up` para atualizar: ele derruba o site antes de saber se as migrations deram certo.

Na troca, quem está abrindo uma página espera cerca de um segundo. Quem estava salvando algo naquele instante pode ver um erro; tentar de novo não duplica nada.

### Voltar a uma versão anterior

As últimas aparecem com `git log --oneline --first-parent -5`, da mais nova para a mais antiga. A primeira é a que está na pasta; a anterior costuma ser a segunda.

```bash
git checkout VERSÃO
sh update.sh
```

As migrations não voltam: o banco fica com a estrutura nova, que a versão anterior também sabe usar. Para retomar a atual, `git checkout main`, `git pull` e `sh update.sh`.

## Cópias do banco

Saem a cada 6 horas, em `deploy/backups`, e ficam 14 dias. Se uma falhar, outra tentativa vem em 5 minutos.

- **Leve-as para fora do servidor, de hora em hora.** Se ele se perder, elas se perdem junto, e só resta a última que saiu: some o que foi marcado depois dela, até sete horas. De outra máquina, no `cron`:

  ```bash
  0 * * * * rsync -a root@SERVIDOR:/CAMINHO/agendaia/deploy/backups/ copias-agendaia/ && find copias-agendaia -name '*.dump' -mtime +14 -delete
  ```

- **Elas têm nome, telefone e conversas de clientes,** sem cifra, e só o `root` as lê. Guarde onde só você entra e cifre antes de pôr no serviço de outra empresa.
- **Uma cópia só vale depois de testada.** Uma vez por mês, restaure uma em outra máquina: o passo a passo está em [RUNBOOK](RUNBOOK.md#restaurar-uma-cópia-do-banco).
- **Guarde o `deploy/.env` em um gerenciador de senhas.** Ele não está nas cópias nem no Git.

Uma a mais, antes de algo arriscado: `docker compose exec backup sh /backup.sh agora`.

## Acompanhar

- **Cadastre `https://SEU-DOMÍNIO/health` em um serviço de monitoramento** que avise você, e peça que ele procure `"status":"ok"` na resposta. Olhar só o código HTTP não basta: com a fila parada ele continua 200, porque o painel funciona.
- **Logs:** `docker compose logs -f web worker`. Cada linha é um JSON com `correlationId`, que liga o pedido do visitante ao que o worker fez depois. Não há nome, telefone nem texto de mensagem.
- **`docker compose ps`** deve mostrar todos `(healthy)`, menos o `proxy`, que não tem checagem própria. O `/health` não vê as cópias do banco: se elas pararem, é aqui que aparece.
- **O sistema do servidor** também precisa de atualização. A pilha volta sozinha depois de reiniciar.

**Uma vez por mês,** atualize o que não é nosso (proxy, Postgres e Redis), que o `update.sh` sozinho não troca, e apague o que as versões antigas deixaram no disco. O site some por uns dez segundos:

```bash
docker compose pull proxy postgres redis
sh update.sh
docker image prune -f
docker builder prune -f
```

## Em outra hospedagem

As imagens do [`Dockerfile`](../Dockerfile) servem em qualquer lugar que rode contêineres. O que não pode faltar:

- **Dois processos da mesma imagem `app`:** o site, com o comando padrão, e o worker, com `node --enable-source-maps worker.mjs`. O worker precisa ficar ligado o tempo todo: hospedagem que dorme sem visita não serve.
- **As migrations antes de cada versão,** com a imagem `admin` e a `DATABASE_ADMIN_URL`.
- **Postgres 17,** com a extensão `btree_gist` e um dono que possa criar papéis. Use a conexão direta: um pool em modo transação, como o PgBouncer, não foi testado.
- **Redis 7 com `maxmemory-policy noeviction`,** exigência da fila: sem memória, ele precisa recusar, e não apagar.
- **Um proxy na frente,** com HTTPS e limite de pedidos por endereço, e nenhum outro caminho até a porta 3000. Sem o limite, 200 conexões insistentes deixam todas as telas um segundo mais lentas ou pior.
- **`TRUSTED_PROXY_COUNT` igual ao número de proxies** que anexam um endereço ao `x-forwarded-for`.
- **Cópias do banco e relógio sincronizado,** por sua conta.

`sh check.sh DOMÍNIO` confere quase tudo isto de fora, em qualquer hospedagem. O resto está em [GO_LIVE](GO_LIVE.md#2-servidor).

**Uma CDN na frente do `proxy` não foi testada,** e muda mais do que uma variável: o `proxy` passaria a ver só os endereços dela, e todos os visitantes dividiriam um limite. Seria preciso dizer ao Traefik quais são os endereços da CDN (`forwardedHeaders.trustedIPs`), pegar o do visitante nas regras de `proxy.yml` (`ipStrategy.depth`) e usar `TRUSTED_PROXY_COUNT=2`. As páginas mudam a cada visita e não podem ficar guardadas nela.
