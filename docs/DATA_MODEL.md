# Modelo de dados

Fonte: [`prisma/schema.prisma`](../prisma/schema.prisma). O que o Prisma não expressa (constraint anti-conflito, CHECKs, índices parciais, papéis e RLS) está em SQL na migration `integrity_and_tenant_isolation`.

## Convenções

- **Tenant em tudo.** Toda tabela de negócio tem `tenant_id`, e as chaves estrangeiras entre elas incluem `tenant_id`.
- **Tempo.** Instantes em `timestamptz` (UTC). Horário recorrente é minuto desde a meia-noite local: 09:00 é `540`, meia-noite do fim do dia é `1440`. `weekday` vai de 0 (domingo) a 6 (sábado).
- **Dinheiro.** Centavos inteiros, em real.
- **IDs.** UUID v7, que nasce em ordem cronológica e mantém o índice compacto.
- **Desativar em vez de apagar.** Profissional, serviço e vínculo têm `active` ou `disabled_at`, porque o histórico aponta para eles.

## Negócio e equipe

```mermaid
erDiagram
    tenants ||--|| tenant_settings : "políticas"
    tenants ||--|| ai_settings : "configura a IA"
    tenants ||--o{ business_hours : "abre em"
    tenants ||--o{ business_closures : "fecha em"
    tenants ||--o{ professionals : emprega
    tenants ||--o{ services : oferece
    tenants ||--o{ memberships : "dá acesso"
    users ||--o{ memberships : possui
    memberships ||--o{ sessions : abre
    professionals |o--o| memberships : "é o login de"
    professionals ||--o{ professional_shifts : "trabalha em"
    professionals ||--o{ professional_breaks : "pausa em"
    professionals |o--o{ time_blocks : "bloqueia"
    professionals ||--o{ professional_services : executa
    services ||--o{ professional_services : "executado por"
```

| Tabela | Guarda |
| --- | --- |
| `tenants` | Nome, slug do link público, fuso, situação |
| `tenant_settings` | Passo dos horários, antecedência para cancelar e remarcar, prazo da oferta da lista de espera, retenção |
| `business_hours` | Intervalos de funcionamento por dia da semana. Sem linha no dia = fechado |
| `business_closures` | Feriados e folgas, dia inteiro |
| `professionals` | Quem atende |
| `professional_shifts`, `professional_breaks` | Turnos e pausas semanais |
| `time_blocks` | Bloqueio pontual. Sem profissional = vale para o negócio todo |
| `services` | Duração, preço, buffers, antecedência mínima e máxima |
| `professional_services` | Quem executa o quê |
| `users` | Login do painel. É global: a mesma pessoa pode atuar em vários negócios |
| `memberships` | Papel do usuário em um negócio e o profissional que ele é |
| `sessions` | SHA-256 do token do cookie |

## Agenda

```mermaid
erDiagram
    customers ||--o{ appointments : agenda
    professionals ||--o{ appointments : atende
    services ||--o{ appointments : "é prestado em"
    appointments |o--o| appointments : "remarcado de"
    appointments ||--o{ reminders : dispara
    customers ||--o{ waitlist_entries : espera
    waitlist_entries ||--o{ waitlist_offers : recebe
```

| Tabela | Guarda |
| --- | --- |
| `customers` | Nome e telefone do cliente final. Único por telefone dentro do negócio |
| `phone_verifications` | Hash do código enviado na página pública |
| `appointments` | O agendamento, com preço congelado e a faixa ocupada com buffers |
| `audit_logs` | Quem fez o quê, com antes e depois. Só inserção |
| `reminder_rules`, `reminders` | Regras do negócio e lembretes gerados por agendamento |
| `waitlist_entries`, `waitlist_offers` | Quem espera e o que foi oferecido |

### A constraint que impede conflito

```sql
ALTER TABLE appointments
  ADD CONSTRAINT appointments_no_double_booking
  EXCLUDE USING gist (
    professional_id WITH =,
    tstzrange(blocked_from, blocked_until, '[)') WITH &&
  )
  WHERE (status IN ('pending_confirmation', 'confirmed', 'completed'));
```

- **Quem garante é o banco**, não uma consulta "está livre?" antes de gravar. Entre duas transações simultâneas, a segunda espera a primeira e recebe o erro `23P01`.
- **Faixa semiaberta `[)`**: quem termina às 15:00 não conflita com quem começa às 15:00.
- **Inclui os buffers.** Com 10 min depois de um e 5 min antes do outro, o intervalo mínimo entre os dois é 15 min.
- **`cancelled`, `no_show` e `rescheduled` liberam o horário.** `completed` continua ocupando: o tempo foi usado de fato.

O que a constraint não cobre fica com o backend, na mesma transação (Fase 2): horário de funcionamento, turnos, pausas, bloqueios, antecedência e se o profissional executa o serviço.

### Situações do agendamento

```mermaid
stateDiagram-v2
    [*] --> pending_confirmation : aguardando o cliente
    [*] --> confirmed : cliente já confirmou
    pending_confirmation --> confirmed
    pending_confirmation --> cancelled
    pending_confirmation --> rescheduled
    confirmed --> completed
    confirmed --> no_show
    confirmed --> cancelled
    confirmed --> rescheduled
```

Remarcar marca o antigo como `rescheduled` (o que libera o horário) e cria outro com `rescheduled_from_id`, na mesma transação. O histórico não se perde.

## Atendimento e IA

```mermaid
erDiagram
    messaging_channels ||--o{ conversations : recebe
    customers ||--o{ conversations : conversa
    memberships |o--o{ conversations : assume
    conversations ||--o{ messages : contém
    conversations ||--o{ ai_runs : interpreta
    messages |o--o{ ai_runs : "é interpretada em"
```

| Tabela | Guarda |
| --- | --- |
| `messaging_channels` | Número de WhatsApp do negócio. O webhook descobre o tenant por `external_id` |
| `conversations` | Situação, categoria, prioridade, etapa e dados já coletados |
| `messages` | Entrada, saída e rascunhos |
| `ai_runs` | Modelo, versão do prompt, latência, tokens, custo e saída validada. Não copia o texto do cliente |
| `ai_settings` | Nome e tom do assistente, limiares, categorias automatizadas, mensagens padrão |

## Confiabilidade

| Tabela | Garante |
| --- | --- |
| `outbox_events` | A intenção de enviar é gravada junto com a mudança. `dedupe_key` única impede registro duplo |
| `idempotency_keys` | Clique duplo ou retry devolve a primeira resposta em vez de repetir a ação |
| `messages.external_id` único | Webhook repetido é descartado |
| `reminders` único por agendamento e antecedência | O mesmo lembrete não é criado duas vezes |
| Uma conversa aberta por cliente e canal | Mensagens simultâneas não abrem duas conversas |

## Isolamento no banco

Dois usuários de conexão e dois papéis de grupo:

| Nome | Tipo | Uso |
| --- | --- | --- |
| Dono (`DATABASE_ADMIN_URL`) | conexão | Migrations, seed e manutenção. Nunca no processo do app |
| App (`DATABASE_URL`) | conexão | Web e worker. **Não tem privilégio próprio**: só pode assumir os papéis abaixo |
| `agendaia_tenant` | papel | Assumido por `withTenant`. RLS limita ao tenant da transação |
| `agendaia_system` | papel | Assumido por `withSystem`, antes de se conhecer o tenant |

Privilégios de `agendaia_tenant` que fogem do "ler, inserir, alterar e apagar o que é seu":

| Tabela | O que pode | Por quê |
| --- | --- | --- |
| `tenants` | Ler; alterar nome, slug, telefone e fuso | Suspender um negócio é decisão da plataforma |
| `tenant_settings`, `ai_settings` | Ler e alterar | Nascem junto com o negócio |
| `users` | Ler id, nome, e-mail e situação de quem é da equipe | O hash da senha é ilegível |
| `sessions` | Nada | Só o login mexe em sessão |
| `audit_logs` | Ler e inserir | Auditoria não se reescreve |
| `professionals`, `services`, `memberships`, `customers`, `appointments`, `waitlist_*`, `reminders`, `messaging_channels`, `outbox_events` | Sem apagar | Desativa, cancela ou anonimiza |

`agendaia_system` lê `tenants`, `users` e `memberships`, e controla `sessions`. Não enxerga cliente, agendamento nem conversa. As próximas fases ampliam isso em migration, com justificativa.

Tabela nova de negócio chama `app.protect_tenant_table`, que liga o RLS, cria a política e concede os privilégios. Um teste percorre o catálogo do Postgres e falha se alguma ficar de fora.

## Dados pessoais (LGPD)

| Onde | O quê | Saída |
| --- | --- | --- |
| `customers` | Nome e telefone | Anonimização: os dois viram nulos, `anonymized_at` é preenchido e o histórico da agenda permanece sem identificar ninguém |
| `messages.body` | Conversa | Apagada após `message_retention_days` (padrão: 180) |
| `phone_verifications` | Telefone | Apagada após expirar |
| `users` | Nome e e-mail da equipe | Desativação |

`audit_logs`, `outbox_events` e `ai_runs` guardam só IDs e campos de agenda. As rotinas de retenção, exportação e exclusão são da Fase 5; o modelo já as comporta.

Encerrar a conta de um negócio é um único `DELETE` em `tenants`, que apaga tudo em cascata. Só o dono do banco consegue executá-lo.
