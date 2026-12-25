# Roteiro

Uma fase por sessão. Cada uma termina em um PR para `main`, e a seguinte só começa depois do merge.

## Fase 1: Fundação

Documentos, esqueleto, Docker Compose, schema e migrations com anti-conflito e isolamento, seed, login e papéis, CI.

## Fase 2: Backend da agenda

Motor de disponibilidade, agendar, remarcar e cancelar em transação, bloqueios e turnos, lista de espera, lembretes, processo `worker` e a API do painel e da página pública. Sem telas novas.

## Fase 3: IA, WhatsApp e fila

Webhook assinado e sem repetição, adapters da Meta, da Anthropic, da OpenAI e `fake`, conversa que agenda, remarca e cancela com resumo e "sim", atendimento humano com rascunho, menu sem IA, caixa de entrada pela API, PARAR e horário de silêncio. Sem telas novas.

Falta ligar as contas de verdade: o que depende de você está em [PROGRESS](PROGRESS.md#bloqueios), e o passo a passo, em [WHATSAPP](WHATSAPP.md).

## Fase 4: Painel e página pública

- **Dashboard do dia:** agendamentos, confirmações pendentes, faltas e ocupação por profissional.
- **Agenda visual** de dia e de semana, por profissional, com criar, editar e cancelar.
- **Inbox,** sobre a API que já existe: categoria, prioridade, situação, histórico completo, rascunho da IA editável e botão de assumir ou devolver para a IA. E um aviso quando uma conversa espera pela equipe: hoje ninguém fica sabendo sem consultar.
- **Situação do atendimento:** confirmar, concluir e marcar falta.
- **Cadastros:** serviços, profissionais, horários, bloqueios, lembretes e políticas.
- **Configurações da IA:** nome do assistente, tom de voz, limiares, mensagens padrão e automação ligada ou desligada por categoria.
- **Configurações das mensagens:** horário de silêncio, número ligado ou desligado e, no cadastro do cliente, se ele pediu PARAR.
- **O que o robô sabe do negócio:** endereço, formas de pagamento e outras respostas prontas. Hoje ele só conhece preços e horário de funcionamento.
- **Página pública** por slug: serviço, profissional, horário livre real, dados do cliente e confirmação. Sem cadastro, com código por telefone quando necessário.
- **Página de status interna,** com alerta e reenvio do que virou `dead`.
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

Falta um provedor de e-mail de verdade, para o convite e a senha nova chegarem a alguém: veja [PROGRESS](PROGRESS.md#bloqueios).

## Fase 5: Qualidade

- `evals/` com 100 mensagens ou mais em pt-BR, rotuladas à mão (intenção, categoria e entidades). Inclui gíria, erro de digitação, áudio transcrito, data ambígua, cliente irritado, tentativa de prompt injection e pedido fora do escopo.
- `npm run eval` gera em `evals/reports/` a acurácia de intenção e de categoria, a precisão das entidades, a taxa de handoff correto e os erros críticos, com meta zero. Compara versões de prompt e de modelo no formato "41/50 vs. 44/50".
- E2E dos fluxos críticos e carga leve no webhook e na disponibilidade.
- Teto diário de mensagens pagas por negócio. Os códigos por telefone têm limite por pessoa e por IP, mas nada segura um ataque vindo de muitos endereços.
- Avisos de vulnerabilidade nas dependências (Dependabot). Os lembretes do próprio Next ficam desligados porque criam arquivo no repositório.
- Revisão de segurança: política de conteúdo (CSP) com nonce e aviso quando uma conta sofre tentativas de muitos endereços.
- LGPD: exportação, anonimização e retenção de cada coluna listada em [DATA_MODEL](DATA_MODEL.md#dados-pessoais-lgpd); limpeza de sessões, códigos, convites, pedidos de senha e chaves de idempotência vencidos, de eventos concluídos do outbox e de logins sem nenhum vínculo.

## Fase 6: Entrega

Dockerfile de produção, guia de deploy, runbook de incidentes (IA caiu, fila travada, WhatsApp fora) e checklist de go-live.

O checklist inclui conferir `TRUSTED_PROXY_COUNT` contra o proxy real. Errado, ele falha calado: para menos, um visitante tranca o login de todos; para mais, qualquer um forja o próprio endereço.

O proxy também precisa limitar pedidos por endereço. Os limites do app protegem senha, telefone e custo, não a máquina: em uma medição, 200 conexões insistindo sem parar, mesmo em uma rota que não existe, deixaram o painel até 6 segundos mais lento.

Entram nele também o provedor de e-mail, os passos de [WHATSAPP](WHATSAPP.md) e o relógio do servidor sincronizado (NTP): é ele que diz se um "sim" veio depois do resumo.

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

- Tela da lista de espera, no painel e na página pública. A API e a distribuição das vagas já existem.
- Pagamento e sinal (`payment_status` já existe).
- Google Calendar em duas vias.
- App móvel nativo.
- Campanhas em massa.
- Migração para o Prisma 8, quando estiver maduro.
