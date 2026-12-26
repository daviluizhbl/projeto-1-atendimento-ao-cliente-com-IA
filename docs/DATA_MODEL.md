# Modelo de dados

Fonte: [`prisma/schema.prisma`](../prisma/schema.prisma). O que o Prisma não expressa (constraint anti-conflito, CHECKs, índices parciais, gatilhos, papéis e RLS) está em SQL nas migrations `integrity_and_tenant_isolation`, `phase_1_hardening`, `phase_2_scheduling`, `phase_3_conversations`, `phase_4_panel`, `phase_5_daily_message_limit` e `phase_5_privacy`.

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
    tenants ||--o{ tenant_slugs : "já foi achado por"
    tenants ||--o{ ready_answers : "ensina ao robô"
    tenants ||--o{ daily_messages : "gasta por dia"
    tenants ||--o{ member_invites : convida
    tenants ||--o{ professionals : emprega
    tenants ||--o{ services : oferece
    tenants ||--o{ memberships : "dá acesso"
    users ||--o{ memberships : possui
    users ||--o| password_resets : "pede senha nova"
    professionals |o--o{ member_invites : "entra como"
    memberships |o--o{ member_invites : manda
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
| `tenants` | Nome, slug do link público, telefone, endereço, formas de pagamento, fuso, situação |
| `tenant_slugs` | Todo slug que o negócio já usou, inclusive o de hoje. Um gatilho em `tenants` o anota. Nenhum outro negócio pode pegá-lo |
| `ready_answers` | O que o robô responde, e as palavras que chamam cada resposta |
| `tenant_settings` | Passo dos horários, antecedência para cancelar e remarcar, prazo da oferta da lista de espera, horário de silêncio, teto de mensagens pagas por dia, retenção |
| `daily_messages` | Quantas mensagens pagas saíram em cada dia do negócio, e quantas eram códigos da página pública |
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
| `member_invites` | Convite para a equipe: e-mail, papel, quem mandou por último e SHA-256 do segredo do link. Um em aberto por e-mail em cada negócio. Sem o hash, o e-mail não saiu |
| `password_resets` | Pedido de senha nova: SHA-256 do segredo do link, prazo e quando foi usado. Um por pessoa: outro pedido troca o link |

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
| `customers` | Nome, telefone e ID do WhatsApp do cliente final, e desde quando ele não quer avisos (PARAR). Basta ter um dos três; telefone e ID não se repetem dentro do negócio |
| `phone_verifications` | Hash do código enviado na página pública e, depois do acerto, o da visita que ele abriu |
| `appointments` | O agendamento, com preço congelado e a faixa ocupada com buffers |
| `audit_logs` | Quem fez o quê, com antes e depois. Só inserção |
| `reminder_rules`, `reminders` | Regras do negócio e lembretes gerados por agendamento |
| `waitlist_entries`, `waitlist_offers` | Quem espera; o que foi oferecido, se o aviso saiu e como terminou |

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
- **Uma escrita por vez em cada agenda.** Antes de gravar, o gatilho `appointments_lock_agenda` chama `app.lock_agenda(professional_id)`, uma trava que dura até o fim da transação e não atinge os outros profissionais. Sem ela, duas inserções simultâneas podem esperar uma pela outra, e o Postgres desfaz uma por deadlock (`40P01`) em vez de acusar o conflito.
- **Quem lê a agenda para decidir trava antes de ler.** Agendar, bloquear, trocar turno e distribuir ofertas chamam `app.lock_agendas`, que recebe vários profissionais e os trava sempre na mesma ordem. Cancelar não disputa horário e não precisa da trava.
- **Faixa semiaberta `[)`**: quem termina às 15:00 não conflita com quem começa às 15:00.
- **Inclui os buffers.** Com 10 min depois de um e 5 min antes do outro, o intervalo mínimo entre os dois é 15 min.
- **`cancelled`, `no_show` e `rescheduled` liberam o horário.** `completed` continua ocupando: o tempo foi usado de fato.

O que a constraint não cobre fica com o backend, na mesma transação: horário de funcionamento, turnos, pausas, bloqueios, antecedência e se o profissional executa o serviço. O passo a passo está em [Como um horário é marcado](ARCHITECTURE.md#como-um-horário-é-marcado).

### Situações do agendamento

```mermaid
stateDiagram-v2
    [*] --> pending_confirmation : aguardando o cliente
    [*] --> confirmed : cliente já confirmou
    pending_confirmation --> confirmed
    pending_confirmation --> cancelled
    pending_confirmation --> rescheduled
    pending_confirmation --> completed
    pending_confirmation --> no_show
    confirmed --> completed
    confirmed --> no_show
    confirmed --> cancelled
    confirmed --> rescheduled
    completed --> no_show : correção
    no_show --> completed : correção
```

Concluir e marcar falta só valem depois de o atendimento começar. A correção de falta para concluído volta a ocupar o horário e esbarra na constraint se alguém já o pegou. A hora em que terminou muda `ends_at` e, junto, `blocked_until`. Digitada errada, corrige-se para menos ou para mais, até a hora de agora, com a mesma constraint por trás.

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
| `conversations` | Quem atende, categoria, prioridade e a etapa em que o cliente está. As situações estão em [Quem atende](ARCHITECTURE.md#quem-atende) |
| `messages` | Entrada, saída e rascunhos. De uma recebida, `created_at` é a hora em que o cliente escreveu, e a ordem dos IDs, a de chegada. `handled_at` diz que a conversa já a levou em conta, e `quoted_external_id`, qual mensagem ela citou. De uma enviada, `sent_at` é quando o provedor aceitou, e `error_code`, por que não chegou |
| `ai_runs` | Modelo, versão do prompt, latência, tokens, custo e saída validada. Não copia o texto do cliente |
| `ai_settings` | Nome e tom do assistente, limiares, categorias automatizadas, mensagens padrão |

## Confiabilidade

| Tabela | Garante |
| --- | --- |
| `outbox_events` | A intenção de enviar é gravada junto com a mudança. `dedupe_key` única impede registro duplo. Quem pega um evento o marca como `processing` e empurra `available_at`; se morrer no meio, o prazo vence e o evento volta à varredura. Termina em `done` ou em `dead`: depois da última tentativa, quando insistir não adianta, ou se a Meta avisa mais tarde que não entregou |
| `outbox_events.ordering_key` e `sequence` | Dos eventos com a mesma chave, só o primeiro inacabado é processado: as respostas de uma conversa saem na ordem |
| `outbox_events.sent_at` | O provedor já aceitou a mensagem: uma nova tentativa não a manda de novo. Volta a ser nulo se ele avisar depois que não a entregou. O ID do evento é o da mensagem e a chave que volta no aviso de entrega |
| `outbox_events.counted_on` | O dia em que a mensagem contou no teto. Insistir com ela no mesmo dia não conta de novo; se não sair, volta a ser nulo |
| `outbox_events.dismissed_at` | A equipe viu o evento abandonado e deixou para lá: ele sai do aviso do painel, e a linha fica |
| `idempotency_keys` | Clique duplo ou retry devolve o que a primeira vez criou, em vez de repetir a ação. Guarda o hash do pedido e o ID criado, por 24 horas |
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
| `tenants` | Ler; alterar nome, slug, telefone, endereço, pagamento e fuso | Suspender um negócio é decisão da plataforma |
| `tenant_slugs` | Ler e inserir | Link antigo não se solta |
| `member_invites` | Sem apagar | O painel cancela. Quem apaga é a limpeza, com o outro papel |
| `password_resets` | Nada | É assunto do login, não de um negócio |
| `tenant_settings`, `ai_settings` | Ler e alterar | Nascem junto com o negócio |
| `users` | Ler id, nome, e-mail e situação de quem é da equipe | O hash da senha é ilegível |
| `sessions` | Nada | Só o login mexe em sessão. Desativar alguém ou trocar a senha as encerra por gatilho |
| `memberships` | Ler; alterar papel, profissional ligado, permissão extra e situação | Vínculo não troca de pessoa, e ninguém entra na equipe sem convite |
| `messaging_channels` | Ler; ligar e desligar | Quem registrasse o número de outro receberia as conversas dele. Cadastrar é ação da plataforma |
| `ai_runs` | Ler, inserir e apagar; alterar só `output` | Limpa a saída no prazo sem reescrever custo e latência |
| `audit_logs` | Ler e inserir | Auditoria não se reescreve |
| `outbox_events` | Apagar só o que terminou bem ou a equipe deixou para lá | O que falta fazer não some, mesmo que a limpeza erre a conta |
| `daily_messages` | Sem apagar | Zerar a conta do dia furaria o teto |
| `professionals`, `services`, `customers`, `appointments`, `waitlist_*`, `reminders` | Sem apagar | Desativa, cancela ou anonimiza |

`agendaia_system` lê `tenants`, `tenant_slugs`, `users` e `memberships`, e controla `sessions` e `password_resets`. Lê os convites e anota o aceite. Uma política do banco só o deixa criar conta e vínculo com um convite em aberto e no prazo para aquele e-mail e aquele papel, e só o deixa trocar uma senha com um pedido em aberto e no prazo da própria pessoa. Outras duas só o deixam apagar convite que já terminou ou venceu, e login sem vínculo nem convite em aberto. De `outbox_events` lê só `id`, `tenant_id`, `status`, `available_at`, `ordering_key` e `sequence`, o bastante para a varredura saber qual evento pegar. De `messaging_channels`, só de quem é o número e se está ligado, para o webhook descobrir o negócio. Não enxerga cliente, agendamento nem conversa. As próximas fases ampliam isso em migration, com justificativa.

Tabela nova de negócio chama `app.protect_tenant_table`, que liga o RLS, cria a política e concede os privilégios. Um teste percorre o catálogo do Postgres e falha se alguma ficar de fora, ou se surgir outra política, view, função com os privilégios do dono ou privilégio que contorne o isolamento.

## Dados pessoais (LGPD)

Três caminhos tiram um dado pessoal do banco: o dono apaga um cliente (`privacy/erase-customer.ts`), o worker apaga quem não aparece há `inactive_customer_retention_days` (padrão: 730), e a limpeza de hora em hora leva o que venceu (`privacy/clean-up.ts`). O dono também baixa uma cópia do que se guarda sobre um cliente (`privacy/export-customer.ts`). Coluna nova que possa citar alguém entra nos três arquivos e nesta tabela.

| Onde | O quê | Saída |
| --- | --- | --- |
| `customers` | Nome, telefone e ID do WhatsApp | Anonimização: os três viram nulos, `anonymized_at` é preenchido e o histórico da agenda permanece sem identificar ninguém |
| `messages.body` | Conversa | O texto vira nulo após `message_retention_days` (padrão: 180) ou com o cliente; a linha fica |
| `messages.external_id` e `quoted_external_id` | IDs de mensagem na Meta, que trazem o telefone codificado | No prazo, viram nulos junto com o texto. Com o cliente, o primeiro vira um resumo que ainda reconhece a mensagem repetida |
| `ai_runs.output` | Interpretação e rascunho da IA, que podem citar o cliente | Vira nula no prazo do texto, ou com o cliente |
| `conversations.state` | O que o cliente está marcando: só IDs, dia, hora e preço | Volta a vazio quando a conversa fecha, a equipe a devolve ou o cliente é apagado |
| `phone_verifications` | Telefone | Linha apagada depois que vencem o código e a visita, ou com o cliente |
| `idempotency_keys.request_hash` e `scope` | Hash de um pedido que levava nome e telefone; no link, também o do telefone | Linha apagada após 24 horas. A do link, também com o cliente |
| `time_blocks.reason` | Texto livre da equipe, que pode citar alguém | Some com o bloqueio, ou no prazo do texto depois que ele termina. Não vai para a auditoria |
| `professional_breaks.label` | Texto livre da equipe, que pode citar alguém | Some com a pausa. Não vai para a auditoria |
| `users` | Nome e e-mail da equipe | Desativação. Login criado há mais de 30 dias, sem vínculo nem convite em aberto, é apagado |
| `member_invites.email` | E-mail de quem foi convidado | Linha apagada depois de o convite ser aceito ou cancelado, ou 30 dias depois de vencer |
| `ready_answers`, `tenants.address` | Texto livre da equipe, que pode citar alguém | A equipe edita ou apaga. Não vai para a auditoria |

`audit_logs` e `outbox_events` guardam só IDs e campos de agenda; em `outbox_events.last_error` vai o código do erro, não a mensagem. Evento concluído ou deixado para lá some depois de 90 dias; sessão e pedido de senha nova, quando vencem. No Redis, os contadores de limite guardam o IP e o hash do telefone ou do e-mail, por até uma hora; os do aviso de conta atacada, só hashes, por até dois dias; a fila guarda só IDs.

Uma mensagem com mais de 30 dias que a Meta ainda entregue é ignorada: o ID que diria se ela é repetida pode ter vencido. É também por isso que o texto fica ao menos esse tempo.

Encerrar a conta de um negócio é um único `DELETE` em `tenants`, que apaga em cascata tudo o que é dele. Só o dono do banco consegue executá-lo. Os logins da equipe (`users`) ficam, porque a pessoa pode atuar em outro negócio; a limpeza leva quem sobrou sem nenhum.
