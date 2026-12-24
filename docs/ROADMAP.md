# Roteiro

Uma fase por sessão. Cada uma termina em um PR para `main`, e a seguinte só começa depois do merge.

## Fase 1: Fundação

Documentos, esqueleto, Docker Compose, schema e migrations com anti-conflito e isolamento, seed, login e papéis, CI.

## Fase 2: Backend da agenda

Motor de disponibilidade, agendar, remarcar e cancelar em transação, bloqueios e turnos, lista de espera, lembretes, processo `worker` e a API do painel e da página pública. Sem telas novas.

## Fase 3: IA, WhatsApp e fila

- Webhook com assinatura, deduplicação e limite de requisições. `MessagingProvider` com adapter da Meta e `fake`.
- `AiProvider` com adapters Anthropic, OpenAI e `fake`, escolhido por variável de ambiente; modelo e versão do prompt em configuração; `ai_runs`.
- [Formato da saída da IA](ARCHITECTURE.md#o-que-a-ia-devolve-fase-3), limiares, resumo de confirmação antes de escrever e handoff com rascunho.
- Máquina de estados da conversa, com expiração e recomeço quando o cliente muda de assunto.
- Menu por palavras-chave sem IA, retries, `dead` e circuit breaker.
- Cadastro do número de WhatsApp pela plataforma, fora do painel do negócio.
- Uma mensagem de cada conversa por vez, para a segunda resposta não sair antes da primeira.
- Aviso ao cliente quando a equipe marca, remarca ou cancela. Hoje só saem lembrete, oferta da lista de espera e código por telefone.
- Resposta ao lembrete que pede confirmação muda a situação do agendamento.

**Pronto quando:** uma conversa simulada agenda, remarca e cancela; com a IA desligada nada se perde; saída inválida não chega à agenda. Os testes cobrem também o horário ocupado no meio da conversa e o cliente que some e volta depois.

**Riscos conhecidos:**
- **Nono dígito.** O `wa_id` da Meta pode vir sem o 9 para celulares brasileiros. Sem normalizar, o mesmo cliente vira dois cadastros e ganha em dobro os limites por telefone. Vale também para o telefone digitado na página pública (`customers/phone.ts`).
- **Cliente sem telefone.** Quem usa nome de usuário no WhatsApp pode chegar só com um [ID da Meta](https://developers.facebook.com/documentation/business-messaging/whatsapp/business-scoped-user-ids), que muda se a pessoa trocar de número. O modelo já aceita; falta decidir quando pedir o telefone e como juntar dois cadastros da mesma pessoa.
- **Janela de 24 horas.** Fora dela o WhatsApp só aceita modelos aprovados pela Meta. Lembretes e ofertas da lista de espera dependem disso. A análise de cada modelo leva [até 24 horas](https://developers.facebook.com/documentation/business-messaging/whatsapp/templates/template-review/), segundo a Meta; a verificação da empresa é um processo à parte, com prazo próprio. Vale começar os dois antes da Fase 3.
- **Pedido para não receber mensagens.** "PARAR" precisa silenciar lembretes. Entra como coluna em `customers`.
- **Mensagem repetida.** Se o worker morre logo depois de enviar, a mensagem sai de novo com a mesma chave. Falta descobrir se a Meta descarta a cópia ou se o adapter precisa fazer isso.
- **Erro que não adianta repetir.** Número inválido não pode gastar 12 tentativas nem continuar na lista de espera, e a mensagem de erro da Meta não pode levar o telefone para o log.
- **ID de mensagem da Meta.** O `wamid` traz o telefone do cliente codificado. Fica só em `messages`, nunca em log nem na fila.
- **Oferta de madrugada.** Um cancelamento às 3h gera oferta às 3h, e quem dorme durante três delas sai da lista. Falta um horário de silêncio por negócio.
- **Preço do código.** Cada código por telefone é uma mensagem paga. Conferir o preço do modelo de autenticação e se os limites atuais bastam.

## Fase 4: Painel e página pública

- **Dashboard do dia:** agendamentos, confirmações pendentes, faltas e ocupação por profissional.
- **Agenda visual** de dia e de semana, por profissional, com criar, editar e cancelar.
- **Inbox:** categoria, prioridade, situação, histórico completo, rascunho da IA editável e botão de assumir ou devolver para a IA.
- **Situação do atendimento:** confirmar, concluir e marcar falta.
- **Cadastros:** serviços, profissionais, horários, bloqueios, lembretes e políticas.
- **Configurações da IA:** nome do assistente, tom de voz, limiares, mensagens padrão e automação ligada ou desligada por categoria.
- **Página pública** por slug: serviço, profissional, horário livre real, dados do cliente e confirmação. Sem cadastro, com código por telefone quando necessário.
- **Página de status interna** e alerta do que virou `dead`.
- **Troca de negócio** para quem tem mais de um vínculo.

**Regras que a fase precisa cumprir:**
- **Equipe por convite,** e senha redefinida pela própria pessoa ([decisão 26](DECISIONS.md#26-ninguém-entra-na-equipe-sem-convite)). O envio de e-mail fica atrás de interface própria, com adapter `fake`.
- **Sempre um dono ativo.** Nenhuma mudança de papel ou desativação deixa o negócio sem `owner`.
- **Mudou quando dá para atender, trava e avisa.** Alterar funcionamento, feriado, serviço ou quem o executa trava as agendas e publica a liberação para a lista de espera, como `weekly-schedule.ts` já faz com os turnos.
- **Quem foi atingido aparece.** Bloqueio e turno novos devolvem os agendamentos em `affected`: a tela precisa mostrá-los.
- **Resumo antes do botão** na página pública ([decisão 40](DECISIONS.md#40-na-página-pública-o-sim-é-o-pedido-de-marcar)), e uma saída "não é você?" que encerra a visita em aparelho emprestado.
- **Uma `Idempotency-Key` por intenção.** A tela só a repete ao tentar de novo o mesmo pedido.
- **Lembrete novo vale para o que for marcado depois.** Se a tela prometer mais, os já marcados precisam ganhar os deles.
- **Link antigo reservado.** Quem troca o slug não pode perder o anterior para um concorrente: o QR code impresso continua por aí.

## Fase 5: Qualidade

- `evals/` com 100 mensagens ou mais em pt-BR, rotuladas à mão (intenção, categoria e entidades). Inclui gíria, erro de digitação, áudio transcrito, data ambígua, cliente irritado, tentativa de prompt injection e pedido fora do escopo.
- `npm run eval` gera em `evals/reports/` a acurácia de intenção e de categoria, a precisão das entidades, a taxa de handoff correto e os erros críticos, com meta zero. Compara versões de prompt e de modelo no formato "41/50 vs. 44/50".
- E2E dos fluxos críticos e carga leve no webhook e na disponibilidade.
- Avisos de vulnerabilidade nas dependências (Dependabot). Os lembretes do próprio Next ficam desligados porque criam arquivo no repositório.
- Revisão de segurança: política de conteúdo (CSP) com nonce e aviso quando uma conta sofre tentativas de muitos endereços.
- LGPD: exportação, anonimização e retenção de cada coluna listada em [DATA_MODEL](DATA_MODEL.md#dados-pessoais-lgpd); limpeza de sessões, códigos e chaves de idempotência vencidos, de eventos concluídos do outbox e de logins sem nenhum vínculo.

## Fase 6: Entrega

Dockerfile de produção, guia de deploy, runbook de incidentes (IA caiu, fila travada, WhatsApp fora) e checklist de go-live.

O checklist inclui conferir `TRUSTED_PROXY_COUNT` contra o proxy real. Errado, ele falha calado: para menos, um visitante tranca o login de todos; para mais, qualquer um forja o próprio endereço.

O proxy também precisa limitar pedidos por endereço. Os limites do app protegem senha, telefone e custo, não a máquina: em uma medição, 200 conexões insistindo sem parar, mesmo em uma rota que não existe, deixaram o painel até 6 segundos mais lento.

O worker sobe junto: hoje ele roda com `tsx`, que é dependência de desenvolvimento, e precisa entrar no build. O Redis de produção precisa de `maxmemory-policy noeviction`, exigência do BullMQ.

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
