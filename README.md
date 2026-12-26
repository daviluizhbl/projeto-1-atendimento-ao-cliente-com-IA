# AgendaIA

Agendamento com IA para negócios de hora marcada: barbearias, salões, clínicas e consultórios. Vários negócios usam a mesma instalação, isolados entre si. O cliente final marca pelo WhatsApp ou por uma página pública; a equipe trabalha pelo painel.

**Situação: as seis fases do MVP estão prontas, e nenhum cliente de verdade o usou ainda.** Funcionam o painel (dia, agenda, atendimentos, clientes, cadastros, equipe e configurações), a página em que o cliente marca sozinho, a conversa que marca, remarca e cancela, com IA ou pelo menu, e a cópia e a exclusão dos dados de um cliente (LGPD).

**O WhatsApp, a IA e o e-mail são simulados até existirem as contas.** O que falta para o primeiro cliente, e o que só você consegue providenciar, está em [Antes do primeiro cliente](docs/GO_LIVE.md). O que foi testado, e o que não foi, está no [progresso](docs/PROGRESS.md).

## Rodar na sua máquina

Você precisa de [Node.js](https://nodejs.org) 22.13 ou mais novo e do [Docker](https://docs.docker.com/get-started/get-docker/) aberto.

```bash
cp .env.example .env
npm install
docker compose up -d --wait
npm run db:setup
npm run dev
```

Abra http://localhost:3000 e entre com uma das contas da barbearia de exemplo. A senha de todas é `agendaia-dev-123`.

| E-mail | Papel | O que vê |
| --- | --- | --- |
| `owner@agendaia.test` | Dono(a) | Tudo |
| `admin@agendaia.test` | Administração | Tudo, sem mexer nos donos |
| `rafael@agendaia.test` | Equipe | Só a própria agenda |
| `diego@agendaia.test` | Equipe, com permissão extra | A agenda de todos |

A página pública da barbearia é http://localhost:3000/agendar/barbearia-do-largo.

Tudo no exemplo é fictício. `npm run db:seed` recria a barbearia com a agenda em volta do dia de hoje e cinco conversas, duas delas à espera da equipe; rode de novo se ela ficar vazia depois de uma semana.

**Conversas, lembretes e lista de espera** rodam em outro processo. Em outro terminal:

```bash
npm run worker
```

Nada sai de verdade: a barbearia de exemplo usa um canal simulado. O código que a página pública pede por telefone, o link do convite e o da senha nova aparecem no terminal do `npm run dev`.

**Porta ocupada?** Suba com `POSTGRES_PORT=5433 REDIS_PORT=6380 docker compose up -d --wait` e troque as portas nas URLs do `.env`.

**Parar:** `docker compose down`. Os dados continuam; `docker compose down -v` apaga tudo.

## Testar

```bash
npm run check                    # lint, formatação, tipos e testes
npx playwright install chromium  # só na primeira vez
npm run test:e2e                 # navegador e carga leve, contra o build de produção
```

Os testes usam o Postgres e o Redis do Docker, em bancos próprios (`agendaia_test`, `agendaia_worker` e `agendaia_e2e`) que são recriados a cada execução. Os seus dados de desenvolvimento não são tocados.

O [CI](.github/workflows/ci.yml) roda tudo isso em cada pull request. Em paralelo, instala a produção do zero em uma máquina limpa, atualiza e restaura uma cópia do banco.

## Avaliar a IA

```bash
npm run eval
```

Passa 155 mensagens rotuladas pelo mesmo código da conversa e conta os erros críticos, com meta zero. Do jeito que o `.env` vem, avalia as regras simples que imitam a IA, sem custo. Para avaliar um modelo de verdade, o que é obrigatório antes de ligá-lo, siga [evals/README.md](evals/README.md): é uma chamada paga por mensagem.

## Pôr no ar

Em um servidor Linux com Docker e um domínio apontando para ele:

```bash
cd deploy
cp .env.example .env             # preencha o domínio e as senhas do banco
docker compose up -d --build --wait
sh check.sh SEU-DOMÍNIO          # confere de fora: HTTPS, portas, limites
```

Para atualizar, `git pull` e `sh update.sh`. O passo a passo, com cada variável, está em [Pôr no ar](docs/DEPLOY.md).

## Documentação

| Documento | Para quê |
| --- | --- |
| [CLAUDE.md](CLAUDE.md) | Regras do projeto, comandos e convenções |
| [Arquitetura](docs/ARCHITECTURE.md) | Fluxo, módulos, segurança e o que acontece quando algo cai |
| [Modelo de dados](docs/DATA_MODEL.md) | Tabelas, a constraint anti-conflito e o isolamento |
| [Decisões](docs/DECISIONS.md) | O que foi escolhido, por quê e o que ficou de fora |
| [Pôr no ar](docs/DEPLOY.md) | Instalar, variáveis de ambiente, atualizar, cópias do banco |
| [Quando algo para](docs/RUNBOOK.md) | O que fazer se a IA, a fila, o WhatsApp ou o site caírem, ou se dois clientes chegarem juntos |
| [Antes do primeiro cliente](docs/GO_LIVE.md) | O que falta conferir e o que só você consegue providenciar |
| [WhatsApp e IA](docs/WHATSAPP.md) | Como ligar as contas de verdade, quanto custa e os cuidados |
| [Avaliação da IA](evals/README.md) | Como medir um modelo antes de ligá-lo |
| [Progresso](docs/PROGRESS.md) | O que está pronto, testado e pendente |
| [Roteiro](docs/ROADMAP.md) | As seis fases e o que vem depois |

Não use com dados reais de clientes antes de passar pela lista de [Antes do primeiro cliente](docs/GO_LIVE.md).
