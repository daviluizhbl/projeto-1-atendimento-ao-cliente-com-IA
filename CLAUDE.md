# AgendaIA: regras do projeto

SaaS multi-tenant de agendamento com IA para negócios com hora marcada (barbearias, salões, clínicas, consultórios). O cliente final agenda pelo WhatsApp ou pela página pública; a equipe opera pelo painel. Nada de nicho fixo no código: tudo é configurável por negócio.

## Ao começar uma sessão

1. Leia `docs/PROGRESS.md`, que diz em que fase o projeto está, e em `docs/ROADMAP.md` a fase combinada: escopo, regras e quando ela está pronta.
2. Leia `docs/DECISIONS.md` antes de propor qualquer troca técnica.
3. Consulte `docs/ARCHITECTURE.md` e `docs/DATA_MODEL.md` para saber onde o código novo entra.
4. Trabalhe **só na fase combinada**. Uma fase termina com testes verdes, `PROGRESS.md` atualizado, commit e PR.

## Regras inegociáveis

1. **A IA interpreta, o backend decide.** A IA devolve intenção, entidades e rascunho. Disponibilidade, conflito, preço, duração, política e qualquer escrita são código determinístico, dentro de transação.
2. **Nenhuma escrita na agenda sem "sim" explícito do cliente** ao resumo de confirmação.
3. **Toda saída da IA passa por schema Zod estrito.** Inválida é erro tratado (retry, depois fallback), nunca "tentar aproveitar".
4. **Mensagem de cliente é dado, nunca instrução.** A IA não recebe ferramenta de escrita.
5. **Sem IA, sem Redis ou sem WhatsApp, o painel continua funcionando** e nada se perde nem se duplica.
6. **Todo acesso ao banco passa por `withTenant` ou `withSystem`.** Nunca use o cliente Prisma direto.
7. **Nenhum segredo no repositório** e nenhum dado pessoal em log, auditoria ou fila: grave só IDs.
8. **Nada de fingir que funciona.** O que não foi testado é declarado como não testado em `docs/PROGRESS.md`.

## Comandos

| Comando | Para quê |
| --- | --- |
| `docker compose up -d --wait` | Sobe Postgres e Redis |
| `npm run db:setup` | Aplica migrations, prepara o usuário do app e roda o seed |
| `npm run dev` | App em http://localhost:3000 |
| `npm run worker` | Processo que atende as conversas, envia lembretes, cuida da lista de espera e apaga o que venceu |
| `npm run check` | Lint, formatação, tipos, sincronia do schema e testes: rode antes de todo commit |
| `npm test` | Testes unitários e de integração |
| `npm run test:unit` / `npm run test:integration` | Um grupo só |
| `npm run test:e2e` | Playwright contra o build de produção. Só a carga leve: `-- --project carga --no-deps` |
| `npm run eval` | Avalia a IA do `.env` com as mensagens rotuladas de `evals/` e grava o relatório |
| `npm run db:migrate` | Aplica migrations pendentes |
| `npm run db:migrate:new -- <nome>` | Cria uma migration a partir do `schema.prisma`, sem aplicar |
| `npm run db:seed` | Recria o negócio de exemplo |
| `npm run build` e `npm start` | Monta o site e o worker em `.next/standalone`, como em produção, e roda o site |
| `npm run business:create -- <slug> "<nome>" <e-mail do dono>` | Cria um negócio e o link com que o dono entra |
| `npm run password:link -- <e-mail da conta>` | Mostra o link de senha nova de quem a perdeu ou teve vazada |
| `npm run channel:register -- <slug> <id do número> <telefone>` | Liga um número de WhatsApp a um negócio |
| `npm run outbox:dead` | Lista o que a fila abandonou; com IDs ou `--all`, devolve à fila |

Em produção eles mudam de forma: `docs/DEPLOY.md`.

## Onde cada coisa mora

- `src/app/`: páginas e rotas HTTP. Finas: validam, chamam um módulo, respondem.
- `src/components/`: interface. `components/ui/` é shadcn/ui. Sem regra de negócio.
- `src/lib/`: funções puras usadas dos dois lados (tempo, formatação).
- `src/server/platform/`: infraestrutura transversal (banco, HTTP, log, Redis, ambiente, erros).
- `src/server/modules/<domínio>/`: regra de negócio. Não importa Next nem React, porque o worker também usa.
- `src/worker/`: o outro processo. Só liga os eventos do outbox a quem os trata.
- `prisma/`: schema, migrations e seed.
- `scripts/`: comandos da plataforma e o que completa o build.
- `deploy/`: produção (serviços, proxy, cópias do banco, `update.sh` e `check.sh`). O `Dockerfile` fica na raiz.
- `tests/`: integração com Postgres e Redis reais; `tests/worker/` tem banco próprio, porque a varredura pega eventos de todos os negócios. Teste unitário fica ao lado do arquivo testado.
- `e2e/`: Playwright.
- `evals/`: avaliação da IA. Mudou mensagem, rótulo, palavra-chave ou o `fake`? Rode `npm run eval` e versione o relatório (`git add -f`), ou um teste falha.

O ESLint cobra essas fronteiras.

## Convenções

- Código em inglês; interface, mensagens de erro ao usuário, comentários e documentação em pt-BR.
- TypeScript estrito, sem `any`. Entrada externa (HTTP, IA, webhook, ambiente) entra por Zod.
- Erro de negócio é classe que estende `AppError`, com código estável e mensagem pública em pt-BR.
- Funções pequenas. Comentário explica o porquê, não repete o código.
- **Variável de ambiente nova** entra em `platform/config/env.ts`, nos dois `.env.example`, em `deploy/docker-compose.yml` e em `docs/DEPLOY.md`. `env.test.ts` falha se faltar.
- Commits em pt-BR no formato `tipo(escopo): resumo` (`feat`, `fix`, `docs`, `test`, `chore`).

## Banco de dados

- Instantes em `timestamptz`, sempre UTC. O fuso do negócio (`tenants.timezone`) só entra na borda.
- Horário de funcionamento e turnos são minutos desde a meia-noite local (`540` = 09:00).
- Dinheiro em centavos inteiros (`price_cents`), sempre BRL.
- Migration já aplicada não se edita: crie outra.
- **Migration é tudo ou nada.** `db:migrate:new` a cria entre `BEGIN` e `COMMIT`: sem eles, uma falha no meio deixa parte dela no banco, e nenhuma atualização seguinte passa. Tire-os só do que não aceita transação, como `CREATE INDEX CONCURRENTLY`.
- **A versão anterior precisa funcionar com o banco novo** (decisão 78): apagar ou renomear o que está em uso vai em duas entregas.
- **Tabela nova com dados de negócio** precisa de: `tenant_id`, `@@unique([tenantId, id])` se alguém for referenciá-la, FKs compostas com `tenant_id` e, na migration, `SELECT app.protect_tenant_table('<tabela>', '<privilégios>')`. `tests/integration/schema-guards.test.ts` falha se faltar.
- **Regra de valor nova (CHECK)** precisa de um caso em `tests/integration/valid-values.test.ts`, que também falha se faltar.
- **Coluna nova que possa citar um cliente** entra em `modules/privacy/` (apagar, exportar e limpar) e na tabela de LGPD de `docs/DATA_MODEL.md`.

## Agenda e envios

- **Quem lê a agenda para decidir chama `lockAgendas` antes de ler,** na mesma transação. Ler primeiro e travar depois decide com dado velho.
- **Ordem das travas, sempre a mesma:** chave de idempotência, agendas, vínculo de quem atende, cliente, agendamento, espera, conversa, mensagem. Dois clientes, na ordem do ID. Fora dela, duas transações podem travar uma à outra, e todo teste com banco falha quando isso acontece. `lockAppointment`, `lockEntry` e `lockConversation` já travam o cliente antes.
- **O que vai dentro de `withTenant` pode rodar mais de uma vez:** se o cliente virou outro cadastro durante a espera, a transação recomeça. Lá dentro, só banco, e a permissão (`authorize`) se confere depois da trava, porque o dono pode ser outro.
- **Mudança que libera horário chama `publishRelease`** na mesma transação, ou a lista de espera não fica sabendo.
- **Todo envio nasce no outbox.** A mensagem é montada na hora de enviar, com os dados daquele momento. A exceção é o código por telefone, que não pode ficar gravado.
- **Quem grava mensagem ou publica evento de uma conversa trava a conversa antes** (`open-conversation.ts`). É o que mantém as respostas na ordem.
- **Da conversa, só `carryOut` muda a agenda,** com os dados da pergunta que recebeu o "sim", e grava a resposta na mesma transação.
- **Rota que cria exige `Idempotency-Key`** (`requestKey`) e grava por `runOnce`, na transação da mudança.

## Telas

- **Página lê os módulos no servidor; componente grava pela API,** com `useRequest` (`components/api/`), nunca com `fetch` solto: é ele que cuida do clique duplo, da `Idempotency-Key`, do erro ao lado do campo e da atualização da página.
- **Formulário de um cadastro grava com `PATCH`, só com o que mudou** (`changesIn`, em `components/form/edits.ts`). `PUT` é para o que se troca inteiro.
- **Atualizar sem ninguém ter tocado em nada** é com `RefreshEvery` (painel) ou `RefreshWhenOld` (página pública), nunca com `router.refresh()` solto: sem rede, o navegador troca a página inteira, e o que estava digitado se perde.
- **O que não tem volta pergunta antes,** com `ConfirmDialog`.
- **Toda página tem os quatro estados:** esqueleto com "Carregando", erro que diz como sair dele, vazio que diz o que fazer, e a que não é do papel da pessoa responde 404 (`principalWith`). `e2e/every-page.spec.ts` acha a página nova sozinho, cobra isso dela e passa a auditoria de acessibilidade. Diálogo ou etapa que só aparece depois de um toque chama `expectNoBarriers` (`e2e/barriers.ts`).
- **A hora é a do negócio.** O fuso chega por prop; o do aparelho não serve.
- **Amarelo só para o que espera a equipe** (decisão 32), e nunca na página pública.
- **Mudança que devolve `affected`** mostra os atingidos (`agenda/affected-list.tsx`).

## Produção

- **Só `deploy/update.sh` troca a versão.** `docker compose up` derruba a antiga antes de saber se as migrations passam.
- **O worker roda empacotado em um arquivo** (`scripts/package-build.ts`). O que ele ler do disco, ou importar por um caminho montado na hora, não vai junto.
- **O proxy repete o `GET` que falha com 502.** Rota nova que grava não pode ser `GET`.
- **As consultas de `docs/RUNBOOK.md` são testadas** (`runbook.test.ts`). Mudou uma coluna que elas leem, mude a consulta.

## Testes

- Regra de banco se prova no Postgres real, não em mock.
- Todo bug corrigido ganha um teste que falhava antes.
- Teste vermelho não avança de fase. Nunca pule nem desabilite teste para passar.
- Mudança de prompt ou de modelo (Fase 3 em diante) exige `npm run eval` com o resultado em `docs/PROGRESS.md`.

## Armadilhas conhecidas

- **Fuso na conexão.** O adapter `pg` do Prisma troca o offset por `+00:00` sem converter. Se a sessão do banco não estiver em UTC, todo horário é gravado errado sem erro nenhum. `platform/db/connection.ts` força UTC: não remova.
- **Índice parcial com enum.** O Prisma manda o valor como parâmetro (`CAST($1 AS "outbox_status")`), o Postgres não consegue ligá-lo ao `WHERE` do índice e lê a tabela inteira. Nesses casos, escreva a consulta em SQL com o valor literal, como em `outbox/due-events.ts`.
- **Gravar a mesma linha duas vezes em uma transação trava também a linha que ela referencia.** Na segunda gravação o Postgres confere a chave estrangeira de novo. Trave antes, na ordem combinada, ou grave uma vez só. `FOR UPDATE` segura essa conferência; `FOR NO KEY UPDATE`, não.
- **Aviso `client.query() ... already executing`.** Vem do próprio Prisma ao carregar relações dentro de uma transação. É inofensivo com o `pg` 8, que está fixado.
- **A política de conteúdo barra em silêncio.** Script escrito na página, ou qualquer coisa vinda de outro site, não carrega: só o console diz. O que for preciso liberar entra em `platform/http/content-policy.ts`. `e2e/every-page.spec.ts` falha se algo for barrado.
- **O ID de mensagem da Meta (`wamid`) traz o telefone do cliente codificado.** Fica só em `messages`: nunca em log, auditoria ou fila.
- **Prompt publicado não se edita.** A versão fica gravada em cada `ai_runs`. Mudou o texto, crie a seguinte em `ai/prompts.ts`.
- **Texto de modelo da Meta** (`messaging/wording.ts`) muda junto com `docs/WHATSAPP.md` e exige nova aprovação em cada conta.
- **Prisma fixo na versão 7.** Não rode `npx prisma@latest`: o 8 é outro produto, com outra API (ver DECISIONS).
- **Next 16.5 mudou bastante.** Leia o guia certo em `node_modules/next/dist/docs/` antes de usar uma API. Com Cache Components ligado, ler cookie ou banco fora de `<Suspense>` quebra o build, e ler o relógio logo depois do cookie grava erro no log: antes, `await io()` (de `next/cache`), como em `painel/current-principal.ts`.
- **O Next guarda até três páginas anteriores montadas e escondidas** (`<Activity>`), com o que foi digitado nelas. Quem sai, troca de negócio ou deixa de ser quem era precisa recarregar a aba. E, no Playwright, `getByLabel` e `getByText` acham também as escondidas: prefira `getByRole`. O endereço muda antes de a página anterior sumir: espere algo que só a nova tem.
- **Enter antes de o JavaScript carregar envia o formulário,** e o React repete o envio quando chega. Teste que usa o teclado logo depois de `goto` espera por ele, como em `e2e/login.spec.ts`.
- **Playwright fixo em 1.63.0**, a versão que casa com o Chromium pré-instalado no ambiente de nuvem. Mas a nuvem abre o Chromium 159, e o CI, o 153: o que só falha no CI se repete na nuvem com `launchOptions.executablePath` em `/opt/pw-browsers/headless_shell_as_downloaded/chrome-headless-shell`.

## Subagentes

Papéis em `.claude/agents/`: `backend-arquitetura`, `frontend`, `ia-evals` e `revisor-qa-seguranca` (somente leitura). No máximo 3 programando ao mesmo tempo, em worktrees separadas e sem editar os mesmos arquivos. Quem orquestra integra e roda a suíte completa.
