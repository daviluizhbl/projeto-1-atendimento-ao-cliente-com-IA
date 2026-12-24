# Roteiro

Uma fase por sessão. Cada uma termina em um PR para `main`, e a seguinte só começa depois do merge.

## Fase 1: Fundação

Documentos, esqueleto, Docker Compose, schema e migrations com anti-conflito e isolamento, seed, login e papéis, CI.

## Fase 2: Backend da agenda

- Motor de disponibilidade: funcionamento, feriados, turnos, pausas, bloqueios, buffers, duração, antecedência e agendamentos existentes, com "qualquer profissional".
- Criar, remarcar e cancelar em transação, com política do negócio, auditoria, outbox e idempotência.
- Erro da constraint (`23P01`) traduzido em "horário ocupado" com alternativas. `40P01` recebe o mesmo tratamento: ainda pode ocorrer em transação que trave duas agendas.
- Bloqueio, turno e pausa chamam `app.lock_agenda` na transação. Quem trava mais de uma agenda pede sempre na mesma ordem.
- Processo `worker` com BullMQ: despacho do outbox, lembretes e lista de espera. `available_at` é o prazo de quem pegou o evento.
- API do painel e da página pública, com limite de requisições e código por telefone.
- `/health` passa a cobrir a fila.

**Pronto quando:** N requisições simultâneas pela API para o mesmo horário resultam em um agendamento e N−1 respostas com alternativas; o worker morto no meio não perde nem duplica.

**A decidir na fase:** com que frequência varrer o outbox e o que acontece com agendamentos dentro de um bloqueio criado depois deles.

## Fase 3: IA, WhatsApp e fila

- Webhook com assinatura, deduplicação e limite de requisições. `MessagingProvider` com adapter da Meta e `fake`.
- `AiProvider` com adapters Anthropic, OpenAI e `fake`, escolhido por variável de ambiente; modelo e versão do prompt em configuração; `ai_runs`.
- [Formato da saída da IA](ARCHITECTURE.md#o-que-a-ia-devolve-fase-3), limiares, resumo de confirmação antes de escrever e handoff com rascunho.
- Máquina de estados da conversa, com expiração e recomeço quando o cliente muda de assunto.
- Menu por palavras-chave sem IA, retries, `dead` e circuit breaker.
- Cadastro do número de WhatsApp pela plataforma, fora do painel do negócio.
- Uma mensagem de cada conversa por vez, para a segunda resposta não sair antes da primeira.

**Pronto quando:** uma conversa simulada agenda, remarca e cancela; com a IA desligada nada se perde; saída inválida não chega à agenda. Os testes cobrem também o horário ocupado no meio da conversa e o cliente que some e volta depois.

**Riscos conhecidos:**
- **Nono dígito.** O `wa_id` da Meta pode vir sem o 9 para celulares brasileiros. Sem normalizar, o mesmo cliente vira dois cadastros.
- **Cliente sem telefone.** Quem usa nome de usuário no WhatsApp pode chegar só com um [ID da Meta](https://developers.facebook.com/documentation/business-messaging/whatsapp/business-scoped-user-ids), que muda se a pessoa trocar de número. O modelo já aceita; falta decidir quando pedir o telefone e como juntar dois cadastros da mesma pessoa.
- **Janela de 24 horas.** Fora dela o WhatsApp só aceita modelos aprovados pela Meta. Lembretes e ofertas da lista de espera dependem disso. A análise de cada modelo leva [até 24 horas](https://developers.facebook.com/documentation/business-messaging/whatsapp/templates/template-review/), segundo a Meta; a verificação da empresa é um processo à parte, com prazo próprio. Vale começar os dois antes da Fase 3.
- **Pedido para não receber mensagens.** "PARAR" precisa silenciar lembretes. Entra como coluna em `customers`.

## Fase 4: Painel e página pública

- **Dashboard do dia:** agendamentos, confirmações pendentes, faltas e ocupação por profissional.
- **Agenda visual** de dia e de semana, por profissional, com criar, editar e cancelar.
- **Inbox:** categoria, prioridade, situação, histórico completo, rascunho da IA editável e botão de assumir ou devolver para a IA.
- **Cadastros:** serviços, profissionais, horários, bloqueios e políticas.
- **Configurações da IA:** nome do assistente, tom de voz, limiares, mensagens padrão e automação ligada ou desligada por categoria.
- **Página pública** por slug: serviço, profissional, horário livre real, dados do cliente e confirmação. Sem cadastro, com código por telefone quando necessário.
- **Página de status interna** e alerta do que virou `dead`.
- **Troca de negócio** para quem tem mais de um vínculo.

**Regras que a fase precisa cumprir:**
- **Equipe por convite,** e senha redefinida pela própria pessoa ([decisão 26](DECISIONS.md#26-ninguém-entra-na-equipe-sem-convite)). O envio de e-mail fica atrás de interface própria, com adapter `fake`.
- **Sempre um dono ativo.** Nenhuma mudança de papel ou desativação deixa o negócio sem `owner`.
- **Link antigo reservado.** Quem troca o slug não pode perder o anterior para um concorrente: o QR code impresso continua por aí.

## Fase 5: Qualidade

- `evals/` com 100 mensagens ou mais em pt-BR, rotuladas à mão (intenção, categoria e entidades). Inclui gíria, erro de digitação, áudio transcrito, data ambígua, cliente irritado, tentativa de prompt injection e pedido fora do escopo.
- `npm run eval` gera em `evals/reports/` a acurácia de intenção e de categoria, a precisão das entidades, a taxa de handoff correto e os erros críticos, com meta zero. Compara versões de prompt e de modelo no formato "41/50 vs. 44/50".
- E2E dos fluxos críticos e carga leve no webhook e na disponibilidade.
- Avisos de vulnerabilidade nas dependências (Dependabot). Os lembretes do próprio Next ficam desligados porque criam arquivo no repositório.
- Revisão de segurança: política de conteúdo (CSP) com nonce e aviso quando uma conta sofre tentativas de muitos endereços.
- LGPD: exportação, anonimização e retenção de cada coluna listada em [DATA_MODEL](DATA_MODEL.md#dados-pessoais-lgpd); limpeza de sessões e códigos vencidos e de logins sem nenhum vínculo.

## Fase 6: Entrega

Dockerfile de produção, guia de deploy, runbook de incidentes (IA caiu, fila travada, WhatsApp fora) e checklist de go-live.

O checklist inclui conferir `TRUSTED_PROXY_COUNT` contra o proxy real. Errado, ele falha calado: para menos, um visitante tranca o login de todos; para mais, qualquer um forja o próprio endereço.

## O MVP está pronto quando

- `docker compose up` e os comandos do README sobem o sistema do zero.
- Dá para agendar, remarcar e cancelar pelo painel, pela página pública e por uma conversa simulada de WhatsApp.
- De dois pedidos simultâneos para o mesmo horário, um vence e o outro recebe alternativa, provado por teste.
- Com a IA desligada, as mensagens esperam na fila, o painel funciona e nada se perde.
- Saída inválida da IA não quebra o fluxo nem grava lixo.
- Conversa de baixa confiança ou assunto sensível cai na inbox com rascunho.
- Um negócio não acessa dados de outro, provado por teste.
- `npm run eval` gera o relatório com zero erros críticos.
- Testes, lint e tipos estão limpos, e a documentação acompanha o código.

## Depois do MVP

- Pagamento e sinal (`payment_status` já existe).
- Google Calendar em duas vias.
- App móvel nativo.
- Campanhas em massa.
- Migração para o Prisma 8, quando estiver maduro.
