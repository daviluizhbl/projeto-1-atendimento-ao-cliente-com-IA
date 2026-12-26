# Progresso

**Fase atual:** 4, Painel e página pública. Pronta, esperando o merge do PR em `main`.
**Próxima:** 5, Qualidade. Começa depois do merge.

| Fase | Situação |
| --- | --- |
| 1. Fundação | concluída em 24/12/2026 |
| 2. Backend da agenda | concluída em 24/12/2026 |
| 3. IA, WhatsApp e fila | concluída em 24/12/2026 |
| 4. Painel e página pública | concluída em 25/12/2026, aguardando merge |
| 5. Qualidade | não iniciada |
| 6. Entrega | não iniciada |

## O que existe

**Fase 1:** banco com proteção contra conflito e isolamento entre negócios, login com três papéis, barbearia de exemplo, `/health` e CI.

**Fase 2:** horários livres, marcar, remarcar, cancelar, bloqueios, turnos, lista de espera e lembretes, pela API.

**Fase 3:** webhook da Meta, conversa que agenda, remarca e cancela depois do "sim", IA (Anthropic, OpenAI ou `fake`), atendimento humano e fila com novas tentativas.

**Fase 4,** as telas, no computador e no celular:

- **Hoje:** o dia de cada profissional, quem falta confirmar, faltas e ocupação.
- **Agenda:** o dia de todos, lado a lado, ou a semana de um profissional. Marca, remarca, cancela, bloqueia, confirma, conclui e registra falta. Quem ficou dentro de um bloqueio ou fora do expediente aparece na hora.
- **Atendimentos:** as conversas por categoria e prioridade, com o motivo de o robô ter chamado a equipe. Dá para editar e enviar a sugestão da IA, responder, assumir, devolver ao robô e encerrar. Um aviso acende em todas as páginas quando alguém espera.
- **Clientes:** busca, cadastro, histórico e PARAR.
- **Cadastros e regras:** serviços, profissionais com turnos e pausas, funcionamento, dias fechados, antecedências, lembretes e silêncio à noite.
- **Robô:** nome, tom, mensagens, quanta certeza ele precisa ter, o que resolve sozinho, endereço, pagamento e respostas prontas.
- **Equipe:** convite, papel, profissional ligado e desativação. Senha esquecida se troca por link, e quem atende em mais de um negócio alterna entre eles.
- **Situação:** o que está ligado, e o que a fila abandonou, para tentar de novo ou deixar para lá.
- **Página pública,** em `/agendar/{endereço do negócio}`: serviço, profissional, horário livre de verdade, código por telefone, resumo e botão. A pessoa também vê, muda e cancela os próprios horários.

As telas estão em [ARCHITECTURE](ARCHITECTURE.md#telas); o porquê de cada escolha, em [DECISIONS](DECISIONS.md#painel-e-página-pública).

## Como a Fase 4 foi verificada

| O quê | Resultado |
| --- | --- |
| Testes unitários e de integração, com Postgres e Redis reais | 1.675 passam, em 79 arquivos |
| Testes contra o build de produção, na tela do computador e na do celular | 252 passam |
| Toda página, achada pelo próprio teste | abre, cabe na tela até com nomes compridos e avisa que está carregando; a que não é do papel da pessoa diz que não existe |
| Auditoria automática de acessibilidade, em toda página e em cada diálogo e etapa | nenhuma barreira de contraste, nome, papel ou título |
| Negócio que acabou de começar | cada tela vazia diz o que falta |
| Página que quebra, uma no painel e uma na pública | diz o que houve, e "Tentar de novo" a traz de volta |
| Do link ao agendamento | escolhe, confirma o celular, lê o resumo, marca, muda e cancela |
| A resposta do "Marcar horário" se perde no caminho | tentar de novo não marca duas vezes, nem com outro nome, nem com a confirmação do celular já vencida |
| O preço muda, ou alguém marca antes | nada é gravado; a pessoa vê o preço novo ou outros horários |
| Fechar um dia, trocar um turno ou mudar um serviço enquanto alguém marca | o horário novo é recusado ou aparece entre os atingidos |
| Quem ficou de fora de uma mudança | aparece na hora, e a equipe resolve um por um na própria tela; quem já foi para outra é avisado |
| O robô chama a equipe, com o worker de verdade | o aviso acende no painel já aberto, e dali se responde |
| Mensagem que chega enquanto alguém responde | ninguém responde, devolve ao robô nem encerra sem vê-la |
| Internet que cai, versão nova no ar, sessão que vence | o que estava digitado fica, e a tela volta a andar sozinha |
| Internet lenta, no painel e na página pública | as outras telas abrem na hora; se algo não foi salvo, um aviso diz o quê |
| Quem trabalha em dois negócios, com uma aba em cada | a aba que ficou para trás não lê nem grava no outro |
| Duas telas abertas no mesmo cadastro | uma não desfaz o que a outra salvou |
| Convite e senha nova, com cliques e pedidos ao mesmo tempo | o link vale uma vez, e quem entra com a senha antiga no instante da troca fica de fora |
| Dois donos que se rebaixam ao mesmo tempo | sempre sobra um |
| Os dois cadastros de uma pessoa viram um enquanto ela ou a equipe muda a agenda | uma mudança espera a outra, e valem as duas |
| Alguém da equipe perde o acesso enquanto um cliente dele escreve | a mensagem entra, e a conversa volta a esperar por alguém |
| "Tentar de novo" o que não chegou | não manda aviso que perdeu o sentido nem repete o que já saiu |
| Aparelho em Tóquio | mostra e grava a hora do negócio |
| Aparelho emprestado, confirmação vencida, página aberta de um dia para o outro | nada de quem estava antes fica na tela, e "hoje" é hoje |
| Navegador de 2023, imitado | marca horário |
| 112 regras quebradas de propósito, uma por vez, antes da revisão (fora da suíte) | todas acusadas por algum teste |
| De 9 a 12 mudanças ao mesmo tempo sobre as mesmas pessoas, sorteadas entre 41, em 1.315 rodadas (fora da suíte) | nenhuma trava a outra; no código anterior, 23 impasses em um minuto |

**Revisão independente, duas vezes.** O agente `revisor-qa-seguranca`, que só lê, passou pelas telas e pelo servidor em separado.

- **Na primeira,** apontou 60 pontos: 3 graves, 14 médios e 43 leves. Os graves eram a internet que caía e apagava o que a pessoa digitava, a gravação no negócio errado por quem tem dois abertos e a página pública que não mostrava horário nenhum em navegador de 2023, como o de um iPhone parado no iOS 16.
- **Na segunda,** conferiu as correções. Nove estavam pela metade, e apareceram mais 25 pontos, nenhum grave: 2 médios, 21 leves e 2 suspeitas. Os médios eram o cancelamento que não se avisava a quem tinha outro horário na mesma hora e os atingidos por uma mudança, que apareciam fora da vista de quem salvou.
- **Os testes novos mostraram mais quatro defeitos:** um pedido lento segurava todos os links da tela; um diálogo reabria sozinho para quem voltava e avançava depressa; o aviso de que algo não foi salvo sumia com uma versão nova no ar; e, na página pública, quem ia ver seus horários antes da resposta não lia que ela falhou.

**Depois do PR aberto, o CI acusou mais um,** que quase sempre se resolvia sozinho. Se os dois cadastros de uma pessoa viravam um no instante em que ela remarcava e escrevia PARAR, as duas transações paravam uma à outra, e o banco desfazia uma delas. Procurando a mesma causa em outros caminhos, apareceram mais cinco casos, todos raros. Nada se perdia, mas a mensagem do cliente esperava a Meta repeti-la, ou a equipe lia um erro ao cancelar um horário ou desativar alguém. Agora todo teste com banco falha se duas transações se travarem, mesmo que a segunda tentativa dê certo.

Está tudo corrigido, cada defeito com um teste que falhava antes. A exceção é por escolha: painel aberto mantém a pessoa dentro ([decisão 66](DECISIONS.md#66-painel-aberto-conta-como-uso)).

A verificação das fases anteriores está nos PRs delas.

## O que não foi testado

- **E-mail de verdade.** Não há provedor: o convite e a senha nova só foram testados com o `fake`, que não envia nada.
- **WhatsApp e IA de verdade.** Continuam simulados: nenhuma mensagem chegou a um telefone, e o prompt nunca rodou em um modelo. A avaliação (`npm run eval`) é da Fase 5.
- **Se a Meta aprova os sete modelos de mensagem** como estão.
- **Outros navegadores e aparelhos.** Só Chromium em Linux, em tela de computador e de celular simulada. Nenhum iPhone, Safari ou Firefox.
- **Leitor de tela de verdade.** A auditoria confere nomes, papéis e contraste, mas ninguém ouviu uma página inteira.
- **Produção.** Nada rodou em servidor com HTTPS e proxy na frente. Os limites por IP dependem de `TRUSTED_PROXY_COUNT` certo.
- **Carga contínua.** Só picos, na Fase 3. O teste de carga é da Fase 5.
- **Worker fora do ambiente de desenvolvimento.** Ele roda com `tsx`; empacotá-lo é da Fase 6.

## O que falta

As fases 5 e 6, na ordem do [ROADMAP](ROADMAP.md), e o provedor de e-mail.

Limites das telas:

- **Lista de espera sem tela,** nem no painel nem na página pública. A API e a distribuição das vagas funcionam.
- **O aviso não toca nem chega ao celular bloqueado.** Ele acende no painel aberto, em até 15 segundos, e no título da aba.
- **Na página pública, mudar o horário mantém o profissional.** Para trocar de pessoa, o cliente cancela e marca de novo.
- **O nome que vale é o primeiro que o cliente deu.** Se ele escrever outro na página pública, o cadastro não muda. A equipe corrige na ficha dele.
- **Quem sai da página pública no meio da confirmação do celular** pede outro código ao voltar. O número não fica guardado, porque o aparelho pode ser emprestado.
- **Dois cadastros da mesma pessoa** só se juntam sozinhos, pela conversa. A equipe não tem como juntá-los.
- **Duas pessoas no mesmo campo:** vale quem salvou por último. O mesmo para horários, turnos e lembretes, que se salvam inteiros.

Limites da conversa:

- **Conversa assumida fica com a equipe** até alguém devolvê-la ou encerrá-la, mesmo que o cliente só volte meses depois.
- **Assunto delicado reconhecido por palavra** (reclamação, cobrança, saúde) vai direto para a equipe, sem sugestão da IA.
- **Resposta pronta só sai pelas palavras cadastradas.** A IA não conhece essas respostas.
- **Uma mensagem pode sair duas vezes** se o worker morrer logo depois de enviá-la e o aviso de entrega da Meta levar mais de um minuto.
- **Quem troca de número de WhatsApp** aparece como outra pessoa.
- **Áudio, imagem e mensagem editada não são lidos.** O robô pede para escrever de novo.
- **O que já estava na fila sai,** mesmo que alguém assuma a conversa naquele instante.
- **Mensagem paga não tem teto por negócio,** só por pessoa e por IP (Fase 5).

Limites da fila e do servidor:

- **Prazo de oferta abandonado pela fila** deixa aquela espera parada até alguém tentar de novo, em Configurações, Situação.
- **Fila de espera enorme.** Com cerca de 600 pessoas esperando o mesmo profissional e um mês inteiro abrindo de uma vez, distribuir as ofertas passa do tempo de uma transação, e ninguém é avisado.
- **Enxurrada de pedidos.** 200 conexões insistindo sem parar deixam o painel segundos mais lento, até em uma rota que não existe. No webhook, avisos falsos que chegam juntos são lidos por inteiro, até 4 MB cada, antes de o limite por IP agir. Essa barreira é do proxy (Fase 6).
- **O que venceu se acumula** no banco até a limpeza automática da Fase 5: eventos concluídos, chaves, códigos e convites.

## Bloqueios

Nenhum para a Fase 5: a avaliação da IA pode começar com o `fake`, mas só vale com um modelo de verdade. Só quem é dono das contas consegue providenciar:

- **Uma chave de API da Anthropic ou da OpenAI,** com um limite de gasto. É o que a Fase 5 mais precisa.
- **A conta do WhatsApp na Meta,** com o número de cada negócio, os sete modelos de mensagem aprovados e uma forma de pagamento. O passo a passo está em [WHATSAPP](WHATSAPP.md).
- **Um provedor de e-mail e o domínio** de onde os convites vão sair.
