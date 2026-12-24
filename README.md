# AgendaIA

Agendamento com IA para negócios de hora marcada: barbearias, salões, clínicas e consultórios. Vários negócios usam a mesma instalação, isolados entre si. O cliente final vai marcar pelo WhatsApp ou por uma página pública; a equipe trabalha pelo painel.

**Situação: Fase 2 de 6 (backend da agenda).** Já funcionam o login com papéis, um painel que mostra a agenda do dia e, pela API, tudo o que acontece com um horário: consultar, marcar, remarcar, cancelar, bloquear, esperar vaga e lembrar o cliente. As telas para isso, a página pública, o WhatsApp e a IA ainda não existem: veja o [roteiro](docs/ROADMAP.md) e o [progresso](docs/PROGRESS.md).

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
| `owner@agendaia.test` | Dono(a) | A agenda de todos |
| `admin@agendaia.test` | Administração | A agenda de todos |
| `rafael@agendaia.test` | Equipe | Só a própria agenda |
| `diego@agendaia.test` | Equipe, com permissão extra | A agenda de todos |

Tudo no exemplo é fictício. `npm run db:seed` recria a barbearia com a agenda em volta do dia de hoje; rode de novo se ela ficar vazia depois de uma semana.

**Lembretes e lista de espera** rodam em outro processo. Em outro terminal:

```bash
npm run worker
```

Nenhuma mensagem sai de verdade: até a Fase 3, o envio é simulado. O código que a página pública pede por telefone aparece no log do `npm run dev`.

**Porta ocupada?** Suba com `POSTGRES_PORT=5433 REDIS_PORT=6380 docker compose up -d --wait` e troque as portas nas URLs do `.env`.

**Parar:** `docker compose down`. Os dados continuam; `docker compose down -v` apaga tudo.

## Testar

```bash
npm run check                    # lint, formatação, tipos e testes
npx playwright install chromium  # só na primeira vez
npm run test:e2e                 # navegador, contra o build de produção
```

Os testes usam o Postgres e o Redis do Docker, em bancos próprios (`agendaia_test`, `agendaia_worker` e `agendaia_e2e`) que são recriados a cada execução. Os seus dados de desenvolvimento não são tocados. O [CI](.github/workflows/ci.yml) roda tudo isso em cada pull request.

## Documentação

| Documento | Para quê |
| --- | --- |
| [CLAUDE.md](CLAUDE.md) | Regras do projeto, comandos e convenções |
| [Arquitetura](docs/ARCHITECTURE.md) | Fluxo, módulos, segurança e o que acontece quando algo cai |
| [Modelo de dados](docs/DATA_MODEL.md) | Tabelas, a constraint anti-conflito e o isolamento |
| [Decisões](docs/DECISIONS.md) | O que foi escolhido, por quê e o que ficou de fora |
| [Progresso](docs/PROGRESS.md) | O que está pronto, testado e pendente |
| [Roteiro](docs/ROADMAP.md) | As seis fases e o que vem depois |

O deploy em produção é a Fase 6. Até lá, não use com dados reais de clientes.
