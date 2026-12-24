# Progresso

**Fase atual:** 2, Backend da agenda. Pronta, esperando o merge do PR em `main`.
**Próxima:** 3, IA, WhatsApp e fila. Começa depois do merge.

| Fase | Situação |
| --- | --- |
| 1. Fundação | concluída em 24/12/2026 |
| 2. Backend da agenda | concluída em 24/12/2026, aguardando merge |
| 3. IA, WhatsApp e fila | não iniciada |
| 4. Painel e página pública | não iniciada |
| 5. Qualidade | não iniciada |
| 6. Entrega | não iniciada |

## O que existe

**Fase 1:** banco com proteção contra conflito e isolamento entre negócios, login com três papéis, painel com a agenda do dia (só leitura), barbearia de exemplo, `/health` e CI.

**Fase 2,** tudo pela API, ainda sem telas novas:

- **Horários livres:** cruza funcionamento, feriados, turnos, pausas, bloqueios, o que já está marcado, os intervalos do serviço e a antecedência. Acerta expediente que vira a meia-noite e mudança de horário de verão.
- **Marcar, remarcar e cancelar,** cada um em uma transação, com prazo para o cliente, auditoria e histórico. Dois pedidos para o mesmo horário: um grava, o outro recebe alternativas.
- **Bloqueios e turnos,** que mostram quais atendimentos já marcados foram atingidos.
- **Lista de espera:** o horário que abre é oferecido a uma pessoa por vez, por ordem de chegada, com prazo para responder. Três avisos seguidos sem resposta encerram a espera.
- **Lembretes,** enviados por um processo separado (`npm run worker`) que tenta de novo quando falha.
- **Página pública e painel:** rotas com limite de requisições, proteção contra clique duplo e, para o cliente, código por telefone no lugar de cadastro.

Como funciona está em [ARCHITECTURE](ARCHITECTURE.md#como-um-horário-é-marcado); o porquê de cada escolha, em [DECISIONS](DECISIONS.md#agenda-espera-e-envios).

## Como a Fase 2 foi verificada

| O quê | Resultado |
| --- | --- |
| Testes unitários e de integração, com Postgres e Redis reais | 595 passam, em 41 arquivos |
| Testes contra o build de produção, por HTTP e no navegador | 36 passam |
| 2, 10 e 100 clientes pedindo o mesmo horário ao mesmo tempo, pela API | um marca; os outros recebem 409 com alternativas |
| 20 pedidos simultâneos por HTTP, no build de produção | um marca, 19 recebem alternativas |
| Marcar ao mesmo tempo que remarcar, bloquear, trocar turno ou aceitar oferta | nunca sobra conflito, e nenhuma trava a outra |
| Conflito e impasse provocados no próprio banco (`23P01` e `40P01`) | viram "horário ocupado", sem deixar rastro |
| Worker morto à força antes de enviar, depois de enviar e antes de gravar | nada se perde; nada se repete no banco; o reenvio leva a mesma chave |
| Redis fora ou apagado no meio | os eventos esperam no banco e saem quando ele volta |
| Um negócio usando os IDs de outro em cada rota, em cada tabela e no worker | não lê, não altera e não recebe pista de que existem |
| Caos, fora da suíte: 3.993 operações aleatórias simultâneas, com 14 workers mortos no meio | nenhum impasse, nenhum erro 500, nenhum dado contraditório no fim |
| 139 proteções quebradas de propósito, uma por vez | todas acusadas por algum teste |
| Motor de horários contra uma versão ingênua, minuto a minuto | iguais em 200 agendas sorteadas |
| 330 mil eventos na tabela do worker | a varredura de cada segundo lê 3 blocos |

**Revisão independente.** Um segundo agente, só com leitura, revisou a fase inteira. Não achou falha crítica nem grave: nenhum caminho para conflito de horário, vazamento entre negócios ou perda de evento. Achou regras erradas na lista de espera, e tudo o que pedia código foi corrigido com um teste que falhava antes:

- marcar com um profissional encerrava a espera por outro;
- quem aceitava e perdia a disputa, ou nem era avisado, contava como quem recusou;
- quem não respondia recebia ofertas sem fim;
- repetir um pedido depois de confirmar o telefone de novo marcava duas vezes;
- código que não saía gastava o limite do telefone.

## O que não foi testado

- **WhatsApp de verdade.** Todo envio passa por um provedor simulado, que não manda nada. Nenhum lembrete, oferta ou código chegou a um telefone.
- **Se o provedor descarta mensagem repetida.** O reenvio leva a mesma chave, mas quem a respeita é o provedor. Isso só se confirma com a Meta, na Fase 3.
- **Produção de verdade.** Nada rodou em servidor com HTTPS e proxy na frente. Os limites por IP dependem de `TRUSTED_PROXY_COUNT` certo.
- **Carga contínua.** Só picos: até 300 pedidos simultâneos para um horário, respondidos em até 2,8 segundos nesta máquina. O teste de carga é da Fase 5.
- **Worker fora do ambiente de desenvolvimento.** Ele roda com `tsx`; empacotá-lo é da Fase 6.
- **Outros navegadores e sistemas.** Só Chromium em Linux.

## O que falta

Tudo o que não está em "O que existe": telas de marcar e de configurar, página pública, WhatsApp, IA e inbox. A ordem está no [ROADMAP](ROADMAP.md).

Limites conhecidos da Fase 2:

- **Marcar, remarcar e cancelar não avisam ninguém.** Hoje só saem lembrete, oferta da lista de espera e código (Fase 3).
- **Oferta pode sair de madrugada,** se alguém cancelar de madrugada, e quem dorme durante três delas sai da lista (Fase 3).
- **Atendimento não muda para concluído nem falta.** Um horário que já passou continua como "Confirmado" (Fase 4).
- **Evento que falhou de vez só aparece no log,** não no `/health` (Fase 4). Se for o prazo de uma oferta, aquela espera fica parada até o fim do período.
- **Fila de espera enorme.** Com cerca de 600 pessoas esperando o mesmo profissional e um mês inteiro abrindo de uma vez, distribuir as ofertas passa do tempo de uma transação, e ninguém é avisado.
- **Enxurrada de pedidos.** 200 conexões insistindo sem parar deixam o painel segundos mais lento, até em uma rota que não existe. Essa barreira é do proxy (Fase 6).
- **Eventos concluídos, chaves e códigos vencidos se acumulam** no banco até a limpeza automática (Fase 5).

A agenda do painel não se atualiza sozinha: é preciso recarregar.

## Bloqueios

Nenhum para a Fase 3, que será construída e testada com adapters `fake`. Para ligar de verdade, só quem é dono da conta consegue providenciar:

- Acesso ao WhatsApp Cloud API na Meta e os modelos de mensagem aprovados.
- Uma chave de API da Anthropic ou da OpenAI.
