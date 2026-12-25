# Progresso

**Fase atual:** 3, IA, WhatsApp e fila. Pronta, esperando o merge do PR em `main`.
**Próxima:** 4, Painel e página pública. Começa depois do merge.

| Fase | Situação |
| --- | --- |
| 1. Fundação | concluída em 24/12/2026 |
| 2. Backend da agenda | concluída em 24/12/2026 |
| 3. IA, WhatsApp e fila | concluída em 24/12/2026, aguardando merge |
| 4. Painel e página pública | não iniciada |
| 5. Qualidade | não iniciada |
| 6. Entrega | não iniciada |

## O que existe

**Fase 1:** banco com proteção contra conflito e isolamento entre negócios, login com três papéis, painel com a agenda do dia (só leitura), barbearia de exemplo, `/health` e CI.

**Fase 2,** pela API: horários livres, marcar, remarcar, cancelar, bloqueios, turnos, lista de espera e lembretes, para o painel e para a página pública.

**Fase 3,** pela conversa e pela API, ainda sem telas novas:

- **Webhook da Meta:** confere a assinatura, reconhece mensagem repetida e guarda a mensagem junto com o pedido de resposta.
- **Conversa que agenda, remarca e cancela.** Entende menu, número da lista, serviço, profissional, dia e hora. Antes de gravar, mostra o resumo e espera o "sim".
- **IA** para o que as palavras-chave não resolvem: Anthropic, OpenAI ou `fake`. Resposta fora do schema é tentada de novo e, na segunda, a conversa vai para a equipe.
- **Atendimento humano:** ver as conversas, assumir, responder, revisar o rascunho da IA, devolver ao robô e encerrar.
- **Fila:** uma resposta por vez em cada conversa, novas tentativas com espera crescente e, no fim, uma lista do que foi abandonado, que dá para reenviar.
- **Avisos:** o cliente fica sabendo quando a equipe marca, remarca ou cancela. PARAR desliga lembretes e vagas, e vaga não é oferecida de madrugada.

Como funciona está em [ARCHITECTURE](ARCHITECTURE.md#como-uma-conversa-funciona); o porquê de cada escolha, em [DECISIONS](DECISIONS.md#conversa-whatsapp-e-ia).

## Como a Fase 3 foi verificada

| O quê | Resultado |
| --- | --- |
| Testes unitários e de integração, com Postgres e Redis reais | 1.208 passam, em 62 arquivos |
| Testes contra o build de produção, por HTTP e no navegador | 40 passam |
| Conversa simulada, do "oi" ao fim, com e sem IA | agenda, remarca e cancela, e só depois do "sim" |
| "Ok", 👍, "sim" escrito antes do resumo, atrasado, repetido ou dito à atendente | não marca nada |
| Horário ocupado ou preço alterado entre o resumo e o "sim" | nada é gravado; a pessoa vê as alternativas ou o preço novo |
| Duas pessoas dizendo "sim" ao mesmo horário | uma fica com ele, a outra recebe alternativas |
| Cliente que some e volta | continua de onde estava ou, depois de duas horas, recomeça |
| IA com 100% de certeza, em cada uma das intenções | nada muda na agenda |
| IA que inventa campo, devolve texto solto, recusa, demora ou cai | nada chega à agenda; vai para o menu ou para a equipe |
| Mensagem repetida pela Meta, até ao mesmo tempo | entra uma vez |
| Assinatura errada ou ausente | 401, e nada é guardado |
| Worker morto à força depois do "sim" do cliente | marca uma vez, e a pessoa é avisada uma vez |
| Redis fora | a mensagem fica guardada, e a equipe lê e responde |
| Servidores que imitam a Meta, a Anthropic e a OpenAI | pedidos, recusas e erros no formato da documentação |
| 40 pessoas escrevendo ao mesmo tempo (e 120, cada uma com dois cadastros que viram um no meio da conversa), com mensagem repetida, equipe interferindo, envio falhando e worker morrendo (fora da suíte) | nada se perde nem se repete; toda mudança na agenda tem um "sim" antes e um aviso depois |
| 74 regras quebradas de propósito, uma por vez (fora da suíte) | todas acusadas por algum teste |

**Revisão independente.** O agente `revisor-qa-seguranca`, que só lê, passou pelo código duas vezes. Na primeira, apontou 19 pontos: 18 foram resolvidos, cada defeito com um teste que falhava antes, e um ficou de fora de propósito (cliente cadastrado sem o nono dígito antes desta fase, o que só existe em banco de desenvolvimento). Na segunda, não achou nada grave: três defeitos leves, corrigidos do mesmo jeito, e um limite, que está na lista abaixo.

O teste com muita gente também achou três defeitos, já corrigidos: alguém podia ficar com o horário sem ser avisado se o worker morresse no meio; dois avisos simultâneos da mesma pessoa davam erro; e juntar dois cadastros enquanto o robô respondia à mesma pessoa podia travar os dois, e a Meta tinha de mandar a mensagem de novo.

A verificação das fases anteriores está nos PRs delas.

## O que não foi testado

- **WhatsApp de verdade.** Nenhuma mensagem chegou a um telefone. O adapter segue a documentação da Meta e só falou com um servidor de imitação.
- **IA de verdade.** O prompt nunca rodou em um modelo: não se sabe quanto ele acerta, demora nem custa. A avaliação com mensagens rotuladas (`npm run eval`) é da Fase 5.
- **Se a Meta aprova os sete modelos de mensagem** como estão.
- **Produção de verdade.** Nada rodou em servidor com HTTPS e proxy na frente. Os limites por IP dependem de `TRUSTED_PROXY_COUNT` certo.
- **Carga contínua.** Só picos. O teste de carga é da Fase 5.
- **Worker fora do ambiente de desenvolvimento.** Ele roda com `tsx`; empacotá-lo é da Fase 6.
- **Outros navegadores e sistemas.** Só Chromium em Linux.

## O que falta

Tudo o que não está em "O que existe": telas de marcar, de configurar e de atender, e página pública. A ordem está no [ROADMAP](ROADMAP.md).

Limites conhecidos da conversa:

- **Ninguém é avisado quando o robô chama a equipe.** É preciso consultar `GET /api/conversations` (Fase 4).
- **Conversa assumida fica com a equipe** até alguém devolvê-la ou encerrá-la, mesmo que o cliente só volte meses depois.
- **O robô só sabe preços e horário de funcionamento.** Quem insiste em perguntar o endereço ou a forma de pagamento acaba com a equipe (Fase 4).
- **Uma mensagem pode sair duas vezes** se o worker morrer logo depois de enviá-la e o aviso de entrega da Meta levar mais de um minuto.
- **Quem troca de número de WhatsApp** aparece como outra pessoa.
- **Áudio, imagem e mensagem editada não são lidos.** O robô pede para escrever de novo.
- **O que já estava na fila sai,** mesmo que alguém assuma a conversa naquele instante.
- **Mensagem paga não tem teto por negócio,** só por pessoa e por IP (Fase 5).

Limites que vêm da Fase 2:

- **Atendimento não muda para concluído nem falta.** Um horário que já passou continua como "Confirmado" (Fase 4).
- **O que a fila abandonou não gera alerta:** aparece no log e em `npm run outbox:dead` (Fase 4). Se for o prazo de uma oferta, aquela espera fica parada até o fim do período.
- **Fila de espera enorme.** Com cerca de 600 pessoas esperando o mesmo profissional e um mês inteiro abrindo de uma vez, distribuir as ofertas passa do tempo de uma transação, e ninguém é avisado.
- **Enxurrada de pedidos.** 200 conexões insistindo sem parar deixam o painel segundos mais lento, até em uma rota que não existe. No webhook, avisos falsos que chegam juntos são lidos por inteiro, até 4 MB cada, antes de o limite por IP agir. Essa barreira é do proxy (Fase 6).
- **Eventos concluídos, chaves e códigos vencidos se acumulam** no banco até a limpeza automática (Fase 5).

A agenda do painel não se atualiza sozinha: é preciso recarregar.

## Bloqueios

Nenhum para a Fase 4. Para ligar o WhatsApp e a IA de verdade, só quem é dono das contas consegue providenciar:

- A conta do WhatsApp na Meta, com o número de cada negócio, os sete modelos de mensagem aprovados e uma forma de pagamento.
- Uma chave de API da Anthropic ou da OpenAI.

O passo a passo está em [WHATSAPP](WHATSAPP.md).
