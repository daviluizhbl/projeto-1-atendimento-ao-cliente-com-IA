# Roteiro

Uma fase por sessão. Cada uma termina em um PR para `main`, e a seguinte só começa depois do merge.

## Fase 1: Fundação

Documentos, esqueleto, Docker Compose, schema e migrations com anti-conflito e isolamento, seed, login e papéis, CI.

## Fase 2: Backend da agenda

- Motor de disponibilidade: funcionamento, feriados, turnos, pausas, bloqueios, buffers, duração, antecedência e agendamentos existentes, com "qualquer profissional".
- Criar, remarcar e cancelar em transação, com política do negócio, auditoria, outbox e idempotência.
- Erro da constraint traduzido em "horário ocupado" com alternativas.
- Processo `worker` com BullMQ: despacho do outbox, lembretes e lista de espera.
- API do painel e da página pública, com limite de requisições e código por telefone.
- `/health` passa a cobrir a fila.

**Pronto quando:** N requisições simultâneas pela API para o mesmo horário resultam em um agendamento e N−1 respostas com alternativas; o worker morto no meio não perde nem duplica.

**A decidir na fase:** com que frequência varrer o outbox e o que acontece com agendamentos dentro de um bloqueio criado depois deles.

## Fase 3: IA, WhatsApp e fila

- Webhook com assinatura e deduplicação. `MessagingProvider` com adapter da Meta e `fake`.
- `AiProvider` com adapters Anthropic, OpenAI e `fake`; schema Zod estrito; `ai_runs`.
- Máquina de estados da conversa, resumo de confirmação antes de escrever, limiares e handoff com rascunho.
- Menu por palavras-chave sem IA, retries, `dead` e circuit breaker.

**Pronto quando:** uma conversa simulada agenda, remarca e cancela; com a IA desligada nada se perde; saída inválida não chega à agenda.

**Riscos conhecidos:**
- **Nono dígito.** O `wa_id` da Meta pode vir sem o 9 para celulares brasileiros. Sem normalizar, o mesmo cliente vira dois cadastros.
- **Janela de 24 horas.** Fora dela o WhatsApp só aceita modelos aprovados pela Meta. Lembretes e ofertas da lista de espera dependem disso. A análise de cada modelo leva [até 24 horas](https://developers.facebook.com/documentation/business-messaging/whatsapp/templates/template-review/), segundo a Meta; a verificação da empresa é um processo à parte, com prazo próprio. Vale começar os dois antes da Fase 3.
- **Pedido para não receber mensagens.** "PARAR" precisa silenciar lembretes. Entra como coluna em `customers`.

## Fase 4: Painel e página pública

Dashboard do dia, agenda visual, inbox com rascunho editável, cadastros, configurações da IA, página pública por slug e troca de negócio para quem tem mais de um vínculo.

## Fase 5: Qualidade

- `evals/` com 100 mensagens ou mais rotuladas à mão, `npm run eval` e comparação entre versões de prompt e de modelo.
- E2E dos fluxos críticos e carga leve no webhook e na disponibilidade.
- Avisos de vulnerabilidade nas dependências (Dependabot). Os lembretes do próprio Next ficam desligados porque criam arquivo no repositório.
- Revisão de segurança e LGPD: retenção, exportação e anonimização; limpeza periódica de sessões e códigos vencidos; política de conteúdo (CSP) com nonce.

## Fase 6: Entrega

Dockerfile de produção, guia de deploy, runbook de incidentes (IA caiu, fila travada, WhatsApp fora) e checklist de go-live.

## Depois do MVP

- Pagamento e sinal (`payment_status` já existe).
- Google Calendar em duas vias.
- App móvel nativo.
- Campanhas em massa.
- Migração para o Prisma 8, quando estiver maduro.
