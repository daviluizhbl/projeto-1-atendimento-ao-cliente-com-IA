# AgendaIA

Agendamento com IA para negócios de hora marcada: barbearias, salões, clínicas e consultórios. Vários negócios usam a mesma instalação, isolados entre si. O cliente final marca pelo WhatsApp ou por uma página pública; a equipe trabalha pelo painel.

**Situação: Fase 5 de 6 (qualidade).** Já funcionam o painel (dia, agenda, atendimentos, clientes, cadastros, equipe e configurações), a página em que o cliente marca sozinho, a conversa que marca, remarca e cancela, com IA ou pelo menu, e a cópia e a exclusão dos dados de um cliente (LGPD). O WhatsApp, a IA e o e-mail são simulados até existirem as contas: veja [como ligar os dois primeiros](docs/WHATSAPP.md). O que vem depois está no [roteiro](docs/ROADMAP.md), e o que foi testado, no [progresso](docs/PROGRESS.md).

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
npm run eval                     # avaliação da IA; sem chave, só com as regras simples
```

Os testes usam o Postgres e o Redis do Docker, em bancos próprios (`agendaia_test`, `agendaia_worker` e `agendaia_e2e`) que são recriados a cada execução. Os seus dados de desenvolvimento não são tocados. O [CI](.github/workflows/ci.yml) roda tudo isso em cada pull request.

## Documentação

| Documento | Para quê |
| --- | --- |
| [CLAUDE.md](CLAUDE.md) | Regras do projeto, comandos e convenções |
| [Arquitetura](docs/ARCHITECTURE.md) | Fluxo, módulos, segurança e o que acontece quando algo cai |
| [Modelo de dados](docs/DATA_MODEL.md) | Tabelas, a constraint anti-conflito e o isolamento |
| [Decisões](docs/DECISIONS.md) | O que foi escolhido, por quê e o que ficou de fora |
| [WhatsApp e IA](docs/WHATSAPP.md) | Como ligar as contas de verdade, quanto custa e os cuidados |
| [Avaliação da IA](evals/README.md) | Como medir um modelo antes de ligá-lo |
| [Progresso](docs/PROGRESS.md) | O que está pronto, testado e pendente |
| [Roteiro](docs/ROADMAP.md) | As seis fases e o que vem depois |

O deploy em produção é a Fase 6. Até lá, não use com dados reais de clientes.
