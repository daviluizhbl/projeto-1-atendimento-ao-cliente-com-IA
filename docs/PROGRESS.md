# Progresso

**Fase atual:** 5, Qualidade. Pronta, esperando o merge do PR em `main`.
**Próxima:** 6, Entrega. Começa depois do merge.

| Fase | Situação |
| --- | --- |
| 1. Fundação | concluída em 24/12/2026 |
| 2. Backend da agenda | concluída em 24/12/2026 |
| 3. IA, WhatsApp e fila | concluída em 24/12/2026 |
| 4. Painel e página pública | concluída em 25/12/2026 |
| 5. Qualidade | concluída em 26/12/2026, aguardando merge |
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

**Fase 5,** qualidade:

- **Avaliação da IA:** `npm run eval` passa 155 mensagens rotuladas pelo mesmo código da conversa, conta os erros críticos e compara modelos e prompts. O caminho para avaliar um modelo de verdade está em [evals/README.md](../evals/README.md).
- **Teto diário de mensagens pagas** por negócio, em Configurações, WhatsApp e lembretes.
- **Privacidade (LGPD):** o dono baixa uma cópia dos dados de um cliente ou os apaga, e diz por quanto tempo guardar conversas e cadastros. De hora em hora, o worker apaga o que venceu.
- **Política de conteúdo:** só roda na página o script que o servidor mandou naquela visita.
- **Aviso de conta atacada:** quem tem a senha errada a partir de dez endereços em um dia fica sabendo pelo painel.
- **Dependabot,** só para vulnerabilidade conhecida. Falta ligá-lo no GitHub (veja [Bloqueios](#bloqueios)).

As telas estão em [ARCHITECTURE](ARCHITECTURE.md#telas); o porquê de cada escolha, em [DECISIONS](DECISIONS.md).

## Como a Fase 5 foi verificada

| O quê | Resultado |
| --- | --- |
| Testes unitários e de integração, com Postgres e Redis reais | 2.082 passam, em 89 arquivos |
| Testes contra o build de produção, na tela do computador e na do celular | 278 passam, com o Chromium 153 (o do CI) e com o 159 |
| `npm run eval` com o `fake` | 0 erros críticos em 155 mensagens. Os outros números estão abaixo |
| As 155 mensagens, no banco de verdade, em resposta a cada uma das cinco perguntas da conversa, com uma IA que tem certeza de tudo | a agenda só muda depois de um "sim" |
| Carga leve: 120 avisos do WhatsApp, 20 deles repetidos, 10 por vez | todos aceitos; 100 clientes, 100 conversas e 100 mensagens, nenhuma a mais nem a menos |
| Carga leve: 100 visitas à página pública e 100 buscas de horário, 10 por vez | nenhuma falha, e todos veem os mesmos horários |
| Lembrete e vaga da lista de espera, com o worker de verdade | o aviso sai, o cliente responde SIM, e a agenda muda |
| Vários envios ao mesmo tempo no fim do dia | nenhum passa do teto; o que não saiu devolve a vez |
| Dados de um cliente apagados | nome, telefone e texto não aparecem em nenhuma tabela, e a mensagem que a Meta repete não o traz de volta |
| Apagar um cliente enquanto ele marca, escreve ou recebe uma resposta | nada fica pela metade |
| Limpeza com dois workers, com linhas em uso e interrompida no meio | cada coisa é apagada uma vez, e o que ainda vale fica |
| Um banco da Fase 4, com os dados de exemplo, recebe as três migrations e uma volta da limpeza | nenhuma linha das 32 tabelas muda |
| Script colocado na página à força | não roda; sem a política, rodaria |
| Todas as páginas, com a política ligada | nada é barrado, e a tela seguinte continua imediata, mesmo com o servidor lento |
| Senha errada a partir de muitos endereços | a pessoa entra do mesmo jeito e é avisada; quem tenta não percebe diferença |
| 64 regras quebradas de propósito, uma por vez (fora da suíte) | todas acusadas por algum teste |

**A avaliação com o `fake`,** que são regras de palavra-chave e não uma IA:

| Medida | Resultado |
| --- | --- |
| Intenção | 91/155 (59%) |
| Categoria | 114/155 (74%) |
| Todas as entidades certas | 125/155 (81%) |
| Precisão das entidades | 115/119 (97%) |
| Encaminhamento certo | 99/136 (73%): 37 mensagens que precisavam da equipe ficaram com o robô |
| Erros críticos | 0 |

O placar prova que a avaliação funciona e serve de ponto de partida. Não diz nada sobre um modelo de verdade.

**Defeitos que esta fase encontrou,** todos corrigidos com um teste que falhava antes: "parem de me mandar mensagem" não valia como PARAR; "segunda via" era lida como segunda-feira; "minha boca inchou" não chamava a equipe; e, na agenda, horários de 15 minutos ficavam pequenos demais para o dedo.

**Revisão independente.** Um revisor que só lê, e não escreveu o código, percorreu a fase inteira e apontou 13 pontos: nenhum crítico, 4 importantes, 8 menores e 1 suspeita. Os doze primeiros foram corrigidos; os que eram defeito ganharam um teste que falhava antes. Os importantes:

- A IA que ainda pensava quando o cliente era apagado gravava, depois, o que tinha entendido dele.
- Com o provedor lento, insistir com o mesmo lembrete gastava uma vez do teto a cada tentativa.
- O painel dizia que as mensagens do dia tinham acabado quando só os códigos tinham.
- A avaliação deixava passar o rascunho que dá a agenda por mudada sem dizer "marquei" ("Agendamento confirmado"), que diz se há vaga ou que troca o dia da semana.

A suspeita ficou como estava: em um banco grande, as migrations parariam as gravações enquanto criam índices, e recusariam um prazo de guarda menor que o mínimo novo. Não há banco em produção.

A verificação das fases anteriores está nos PRs delas.

## O que não foi testado

- **E-mail de verdade.** Não há provedor: o convite e a senha nova só foram testados com o `fake`, que não envia nada.
- **WhatsApp e IA de verdade.** Continuam simulados: nenhuma mensagem chegou a um telefone, e o prompt nunca rodou em um modelo. A avaliação está pronta e só rodou com o `fake`.
- **Mensagens de clientes de verdade.** As 155 da avaliação foram inventadas e rotuladas pela IA que programou o projeto. Ninguém que atende no balcão as conferiu.
- **Se a Meta aprova os sete modelos de mensagem** como estão.
- **Outros navegadores e aparelhos.** Só Chromium em Linux, em tela de computador e de celular simulada. Nenhum iPhone, Safari ou Firefox.
- **Leitor de tela de verdade.** A auditoria confere nomes, papéis e contraste, mas ninguém ouviu uma página inteira.
- **Produção.** Nada rodou em servidor com HTTPS e proxy na frente. Os limites por IP dependem de `TRUSTED_PROXY_COUNT` certo.
- **Carga pesada ou contínua.** Só picos: cem pedidos de cada tipo, dez por vez, com servidor, banco e teste na mesma máquina. O tempo em produção depende do servidor.
- **O Dependabot em ação.** O arquivo segue a documentação do GitHub, mas nenhum PR dele foi visto.
- **Os prazos de guarda em meses de uso.** O teste avança a data; ninguém esperou 180 dias.
- **Worker fora do ambiente de desenvolvimento.** Ele roda com `tsx`; empacotá-lo é da Fase 6.

## O que falta

A [Fase 6](ROADMAP.md#fase-6-entrega), a avaliação de um modelo de IA de verdade e o provedor de e-mail.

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

Limites da fila e do servidor:

- **Prazo de oferta abandonado pela fila** deixa aquela espera parada até alguém tentar de novo, em Configurações, Situação.
- **Fila de espera enorme.** Com cerca de 600 pessoas esperando o mesmo profissional e um mês inteiro abrindo de uma vez, distribuir as ofertas passa do tempo de uma transação, e ninguém é avisado.
- **Enxurrada de pedidos.** 200 conexões insistindo sem parar deixam o painel segundos mais lento, até em uma rota que não existe. No webhook, avisos falsos que chegam juntos são lidos por inteiro, até 4 MB cada, antes de o limite por IP agir. Essa barreira é do proxy (Fase 6).

Limites da privacidade e do custo:

- **Quem foi apagado e volta** é um cliente novo, sem histórico e sem o PARAR que tinha dado.
- **O que a Meta e o provedor de IA guardam** não é apagado daqui. Depende do contrato com cada um.
- **O aviso de conta atacada só aparece no painel.** Quem não entra não o vê.
- **O que passa do teto do dia espera uma pessoa:** aumentar o limite e mandar de novo, em Configurações, Situação.

## Bloqueios

Nenhum para começar a Fase 6. Só quem é dono das contas consegue providenciar:

- **Uma chave de API da Anthropic ou da OpenAI,** com um limite de gasto. Sem ela, a IA não pode ser avaliada nem ligada.
- **O Dependabot ligado no GitHub:** Settings, Advanced Security, "Dependabot alerts" e "Dependabot security updates".
- **A conta do WhatsApp na Meta,** com o número de cada negócio, os sete modelos de mensagem aprovados e uma forma de pagamento. O passo a passo está em [WHATSAPP](WHATSAPP.md).
- **Um provedor de e-mail e o domínio** de onde os convites vão sair.
