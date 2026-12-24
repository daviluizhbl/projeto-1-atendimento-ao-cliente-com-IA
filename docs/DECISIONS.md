# Decisões

Cada item: o que foi decidido, por quê, e o que ficou de fora. Para mudar uma decisão, acrescente uma nova que a substitua; não apague a antiga.

## Estrutura

### 1. Um pacote com dois processos, não um monorepo

`web` (Next.js) e `worker` (filas) saem do mesmo `package.json` e compartilham `src/server`.

**Por quê:** os dois processos usam a mesma regra de negócio. Separar em pacotes traria build e versionamento internos sem isolar nada que o ESLint já não isole.
**Descartado:** `apps/web` + `apps/worker` + `packages/*`. Vale revisitar se surgir um segundo app com ciclo próprio.

### 2. Escrita por rotas HTTP, não por Server Actions

O painel, a página pública e os testes usam a mesma API.

**Por quê:** uma única superfície para autenticar, limitar, validar e testar. Server Actions criariam um segundo caminho de escrita com regras próprias.

### 3. Schema completo do MVP já na Fase 1

As 28 tabelas nascem juntas, inclusive as que só ganham código nas Fases 2 e 3.

**Por quê:** isolamento por tenant e chaves compostas são caros de acrescentar depois. Ajustes futuros entram como novas migrations.

## Banco de dados

### 4. Anti-conflito por constraint de exclusão

Detalhes em [DATA_MODEL](DATA_MODEL.md#a-constraint-que-impede-conflito).

**Por quê:** vale para qualquer caminho de escrita, inclusive um script ou um bug. Lock consultivo só protege quem lembra de pedi-lo.
**Consequência:** a Fase 2 ainda usa lock por profissional para regras que cruzam tabelas (bloqueio criado ao mesmo tempo que um agendamento).

### 5. Isolamento em camadas, com RLS por papel de banco

`withTenant` executa `SET LOCAL ROLE agendaia_tenant` e fixa `app.tenant_id` na transação.

**Por quê:** se alguém esquecer o filtro, o banco filtra; se esquecer o `withTenant`, a consulta falha com erro em vez de vazar ou vir vazia.
**Custo aceito:** cada acesso vira uma transação, com uma ida a mais ao banco.
**Descartado:** um banco ou schema por negócio (migrations multiplicadas por cliente) e filtro só no código (um esquecimento vaza).

### 6. Usuário de banco do app separado do dono

`DATABASE_URL` (app, sem privilégio próprio) e `DATABASE_ADMIN_URL` (migrations). `npm run db:migrate` cria e atualiza o usuário do app a partir da própria `DATABASE_URL`.

**Por quê:** o processo exposto à internet não consegue alterar tabela, ler hash de senha pelo caminho do tenant nem reescrever auditoria.

### 7. Chaves estrangeiras compostas com `tenant_id`

**Por quê:** torna impossível gravar um agendamento do negócio A com cliente, serviço ou profissional do B, mesmo com o ID certo em mãos.
**Custo aceito:** um índice único `(tenant_id, id)` a mais nas tabelas referenciadas.

### 8. `completed` continua ocupando o horário

**Por quê:** dois atendimentos reais no mesmo horário, com o mesmo profissional, são erro de dado. `no_show` libera, porque o horário ficou vago.
**Consequência:** para encaixar alguém depois de um serviço que acabou cedo, o painel precisará encurtar o atendimento concluído (Fase 4).

### 9. Oferta da lista de espera não reserva o horário

**Por quê:** segurar o horário por 30 minutos para alguém que pode não responder custa agendamentos. Aceitar passa pelo fluxo normal: quem confirma primeiro leva, e a mensagem avisa disso.

### 10. Horário local em minutos inteiros

**Por quê:** `540` é inequívoco e fácil de somar. O tipo `time` do Postgres vira um `Date` de 1970 em UTC no Prisma, fonte clássica de erro de fuso.

### 11. Conexão forçada em UTC

O adapter `pg` do Prisma 7 substitui o offset do `timestamptz` por `+00:00` sem converter. Com a sessão em `America/Sao_Paulo`, gravar 18:00Z salvou 21:00Z, e a leitura devolveu 18:00Z, escondendo o erro.

**Decisão:** o cliente abre a conexão com `TimeZone=UTC` e o usuário do app também é configurado assim. Há teste de regressão.

## Versões

### 12. Prisma 7.10, não 8

**Por quê:** o 8.0.1 saiu em 22/12/2026, dois dias antes deste projeto. É uma reescrita, com API, CLI e formato de migration novos. O 7 recebe correções por 18 meses.
**Cuidado:** o schema evita o que o assistente de migração do 8 recusa (`citext`), então o e-mail é `text` com CHECK de minúsculas.

### 13. TypeScript 6.0, não 7

**Por quê:** `typescript-eslint` e `eslint-config-next` exigem versão menor que 6.1. Sem eles, perderíamos o lint com tipos.

### 14. Next.js 16.5 com Cache Components ligado

**Por quê:** é o padrão de projetos novos e será obrigatório na próxima versão maior. Adotar agora evita migrar as telas da Fase 4 depois.
**Consequência:** sessão e banco são lidos dentro de `<Suspense>`.

### 15. Versões exatas no `package.json`

**Por quê:** atualização é decisão, não efeito colateral de `npm install`. `@playwright/test` fica em 1.63.0 para casar com o Chromium do ambiente de nuvem.

## Autenticação

### 16. Sessão própria com token opaco no banco

**Por quê:** revogação imediata (desativou, caiu), nenhuma dependência paga e nenhum segredo de assinatura para vazar ou rotacionar.
**Descartado:** JWT (não se revoga sem uma lista no banco, que é justamente a sessão), Auth.js (login por senha só com JWT) e Better Auth (traria tabelas e modelo de organização próprios, que competiriam com `memberships` e com o RLS).

### 17. Usuário global com vínculos por negócio

**Por quê:** quem trabalha em dois salões usa um login só. Colocar o papel direto no usuário exigiria refazer autenticação e dados mais tarde.
**Na Fase 1:** quem tem mais de um vínculo entra no mais antigo. A troca de negócio na interface é da Fase 4.

### 18. Argon2id com os parâmetros da OWASP

19 MiB, 2 iterações, 1 thread, via `@node-rs/argon2` (binário pronto, sem compilar).

### 19. Limite de login no Redis, com memória como reserva

5 falhas em 15 minutos por e-mail + IP e 30 por IP. A tentativa é contada **antes** de checar a senha, para que requisições paralelas não passem todas juntas.

**Por quê e-mail + IP:** limitar só por e-mail deixaria qualquer um trancar o dono para fora.
**Em IPv6,** conta o bloco /64, que é o que uma conexão recebe. Contar por endereço deixaria trocar de IP a cada tentativa.
**Se o Redis cair:** o limite passa para a memória do processo, e o login continua.
**Depende de:** o app estar atrás de um proxy que anexe o IP real em `x-forwarded-for`. `TRUSTED_PROXY_COUNT` diz quantos proxies existem.

## Código e qualidade

### 20. `date-fns` com `@date-fns/tz`

**Por quê:** trata fuso IANA e horário de verão, e é a biblioteca de data que o calendário do shadcn/ui já usa. O Node 22 ainda não tem Temporal nativo.

### 21. Teste de integração com Postgres e Redis reais

**Por quê:** constraint, RLS e concorrência não existem em mock. Os testes criam o banco `agendaia_test` do zero a cada execução e nunca tocam no de desenvolvimento.

### 22. CI no GitHub Actions desde a Fase 1, seguindo o README

**Por quê:** a aprovação acontece pelo celular, sem rodar nada localmente. O check verde no PR é a evidência de que a fase está sã.
**Como:** o CI usa o mesmo Docker Compose, o mesmo `.env.example` e os mesmos comandos do README, em vez dos `services` do GitHub. Se o passo a passo quebrar, o CI quebra junto.

### 23. Seed só em banco local

A senha das contas de exemplo está no README. Rodar o seed em um banco público abriria uma conta de dono com senha conhecida.

**Decisão:** o seed se recusa a rodar se o host do banco não for local.

### 24. Política de conteúdo (CSP) parcial por enquanto

Os cabeçalhos já proíbem embutir o painel em outro site, enviar formulário para fora e trocar a base dos links. Falta restringir scripts.

**Por quê:** restringir script no Next exige um nonce por requisição, que desliga a pré-renderização das páginas. A troca faz sentido com as telas prontas, na revisão de segurança da Fase 5.

### 25. Limite de 100 kB no corpo das requisições

**Por quê:** `request.json()` lê tudo antes de validar, então um corpo gigante ocuparia a memória do processo. A leitura para no limite. O webhook do WhatsApp (Fase 3) lê o corpo bruto para conferir a assinatura e terá limite próprio.
