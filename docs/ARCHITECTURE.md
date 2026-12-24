# Arquitetura

## O princípio que organiza tudo

A IA é uma API externa que pode cair, demorar ou inventar. Por isso ela só **interpreta** texto. Quem **decide** é o backend, com regras determinísticas e transação no banco.

| Quem | Faz | Nunca faz |
| --- | --- | --- |
| IA | Identifica intenção, extrai serviço/data/hora, classifica, redige rascunho | Consultar ou escrever no banco, afirmar horário livre, preço ou profissional |
| Backend | Calcula disponibilidade, aplica política, grava, confirma | Executar algo que a IA "pediu" sem validar |
| Pessoa | Assume conversas difíceis, edita rascunhos, opera a agenda | Depender da IA para trabalhar |

## Fluxo de uma mensagem

```mermaid
flowchart TD
    C[Cliente no WhatsApp] -->|mensagem| W[Webhook<br/>valida assinatura<br/>descarta duplicada]
    W -->|mesma transação:<br/>mensagem + evento| DB[(PostgreSQL)]
    W -->|200 rápido| C
    DB -->|outbox| Q[[Fila BullMQ / Redis]]
    Q --> WK[Worker]
    WK -->|texto + contexto| IA[AiProvider<br/>Anthropic ou OpenAI]
    IA -->|JSON| V{Schema Zod<br/>válido?}
    V -->|não, após retries| H
    V -->|sim| D{Confiança e<br/>assunto}
    D -->|alta| B[Backend da agenda<br/>disponibilidade, política,<br/>resumo e 'sim' do cliente]
    D -->|média| P[Pede esclarecimento]
    D -->|baixa ou sensível| H[Handoff humano<br/>inbox com rascunho]
    B --> DB
    B --> R[Resposta via outbox]
    P --> R
    H -->|pessoa revisa e envia| R
    R --> M[MessagingProvider<br/>Meta ou fake]
    M --> C
    H -.-> DEP[Departamentos:<br/>agendamento, financeiro, suporte,<br/>cancelamentos, reclamações]
```

A página pública e o painel entram direto no **backend da agenda**, sem passar pela IA. Os três canais usam o mesmo motor e a mesma proteção contra conflito.

## Processos

| Processo | O que roda | Quando entra |
| --- | --- | --- |
| `web` | Next.js: painel, página pública, API, webhook | Fase 1 |
| `worker` | Consome filas: mensagens, envios, lembretes, lista de espera | Fase 2 |
| PostgreSQL | Fonte da verdade, inclusive de "o que falta enviar" (outbox) | Fase 1 |
| Redis | Filas e limites de requisição. Pode ser perdido sem perder dado | Fase 1 |

É **um único pacote** com dois pontos de entrada, não um monorepo (motivo em [DECISIONS](DECISIONS.md)).

## Módulos e fronteiras

```
src/
  app/                    páginas e rotas HTTP (finas)
  components/             interface
  lib/                    funções puras: tempo, formatação
  server/
    platform/             infraestrutura transversal
      config/             variáveis de ambiente validadas
      db/                 withTenant, withSystem
      errors/             AppError e derivados
      http/               molde de rota, origem, IP, correlação
      logging/            pino com correlation ID
      redis/              conexão
    modules/              regra de negócio
      auth/               login, sessão, papéis                    F1
      health/             checagens de saúde                       F1
      scheduling/         disponibilidade, agendamento, espera     F1 (leitura) → F2
      catalog/            serviços, profissionais, horários        F2
      messaging/          MessagingProvider, webhook, outbox       F3
      ai/                 AiProvider, prompts, schema de saída     F3
      conversations/      estado da conversa, handoff, inbox       F3
      privacy/            exportar, anonimizar, retenção           F5
  worker/                 ponto de entrada das filas               F2
```

Regras, cobradas pelo ESLint:

- `server/modules` não importa Next nem React: o worker usa o mesmo código.
- `components` não importa `server`.
- Só `server/platform/db` enxerga o cliente Prisma.

## Isolamento entre negócios

Quatro camadas independentes. Um erro em uma não vaza dado:

1. **Código.** Toda função recebe o tenant do usuário autenticado e filtra por `tenantId`. O tenant nunca vem do corpo da requisição.
2. **Row Level Security.** `withTenant` abre a transação, assume o papel `agendaia_tenant` e fixa o tenant. Consulta sem filtro devolve só as linhas daquele negócio.
3. **Chaves estrangeiras compostas.** `(tenant_id, professional_id)` referencia `(tenant_id, id)`: o banco recusa agendamento do negócio A com profissional do B.
4. **Falha barulhenta.** O usuário de banco do app não tem privilégio próprio. Consulta fora de `withTenant`/`withSystem` dá "permission denied", não resultado vazio.

`withSystem` existe para o que acontece antes de se saber o tenant (login, validação de sessão). O papel `agendaia_system` só enxerga `users`, `sessions`, `memberships` e `tenants`: não lê cliente nem agendamento.

## Autenticação e papéis

- E-mail e senha, com Argon2id. Sem serviço externo.
- Sessão é um token aleatório de 256 bits em cookie `HttpOnly`, `SameSite=Lax` e `Secure` em produção. O banco guarda só o SHA-256 dele, então vazar a tabela não permite entrar.
- Expira com 7 dias sem uso ou 30 dias no total. Desativar usuário, vínculo ou negócio derruba o acesso na requisição seguinte.
- Login limitado por e-mail + IP e por IP. Senha errada e e-mail inexistente recebem a mesma resposta, e os dois pagam o custo de conferir uma senha: nem o texto nem o tempo revelam quem tem conta.
- Requisição que altera dados com `Origin` de outro site é recusada (CSRF).
- Uma pessoa pode ter vínculo com mais de um negócio, com papel diferente em cada um.

| Permissão | `owner` | `admin` | `staff` |
| --- | :---: | :---: | :---: |
| Ver e alterar a própria agenda | sim | sim | sim |
| Ver a agenda de todos | sim | sim | só com permissão |
| Alterar a agenda de todos | sim | sim | não |
| Serviços, profissionais e horários | sim | sim | não |
| Dados e políticas do negócio | sim | sim | não |
| Equipe do painel | sim | sim | não |
| Inbox de atendimentos | sim | sim | não |
| Configurações da IA | sim | sim | não |
| Gerenciar outros donos | sim | não | não |
| Exportar e excluir dados de clientes (LGPD) | sim | não | não |

A fonte é `src/server/modules/auth/permissions.ts`; o teste ao lado trava a matriz.

## O que acontece quando algo cai

| Falha | Comportamento | Fase |
| --- | --- | --- |
| IA fora ou lenta | Timeout curto, retry com backoff e jitter, circuit breaker. Depois, menu por palavras-chave e inbox manual | 3 |
| IA devolve JSON inválido | Registra em `ai_runs`, tenta de novo, depois handoff. Nada é gravado na agenda | 3 |
| Redis fora | Painel e página pública seguem. Limite de login passa para a memória do processo. Eventos esperam no outbox | 1 (login), 2 |
| WhatsApp fora | Mensagem fica no outbox e é reenviada. Após N tentativas vira `dead` e aparece no painel | 3 |
| Worker morre no meio | O evento continua pendente e outro worker retoma. A chave de idempotência impede envio duplo | 2 |
| Dois clientes no mesmo horário | A constraint do Postgres deixa um passar. O outro recebe alternativas | 1 (constraint), 2 |
| Banco fora | `/health` responde 503 e o balanceador tira a instância | 1 |

## Contratos dos provedores (Fase 3)

Ficam em `modules/ai` e `modules/messaging`. O resto do sistema só conhece a interface.

```ts
interface AiProvider {
  readonly name: "anthropic" | "openai" | "fake";
  /** Devolve o texto cru. Validar é trabalho de quem chama, para nenhum adapter "ajeitar" a saída. */
  interpret(request: InterpretRequest, signal: AbortSignal): Promise<RawInterpretation>;
}

interface MessagingProvider {
  readonly name: "whatsapp_cloud" | "fake";
  verifySignature(rawBody: string, headers: Headers): boolean;
  parseInbound(rawBody: string): InboundEvent[];
  send(message: OutboundMessage, signal: AbortSignal): Promise<{ externalId: string }>;
}
```

## Observabilidade

- Log em JSON (pino) com `correlationId` em toda linha. Ele entra pelo cabeçalho `x-correlation-id` ou é gerado, volta na resposta e, a partir da Fase 2, segue nos jobs.
- Chaves sensíveis (senha, token, cookie, telefone, e-mail, nome, texto de mensagem) são censuradas pelo logger como rede de proteção. A regra é não mandá-las.
- `GET /health`: `ok`, `degraded` (Redis fora, painel funciona) ou `down` com 503 (banco fora). A fila entra na Fase 2.
