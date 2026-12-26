# Progresso

**Fase atual:** 6, Entrega. Pronta, esperando o merge do PR em `main`. É a última do MVP.
**Depois dela:** o que falta para o primeiro cliente depende de contas, e está em [GO_LIVE](GO_LIVE.md).

| Fase | Situação |
| --- | --- |
| 1. Fundação | concluída em 24/12/2026 |
| 2. Backend da agenda | concluída em 24/12/2026 |
| 3. IA, WhatsApp e fila | concluída em 24/12/2026 |
| 4. Painel e página pública | concluída em 25/12/2026 |
| 5. Qualidade | concluída em 26/12/2026 |
| 6. Entrega | concluída em 26/12/2026, aguardando merge |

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

**Fase 6,** entrega:

- **Produção em um servidor só,** em `deploy/`: proxy com HTTPS e limite de pedidos por endereço, site, worker, Postgres, Redis e cópias do banco a cada seis horas.
- **Imagens de produção.** O site e o worker saem de uma só, sem a senha do dono do banco. As migrations saem de outra.
- **Checagens de saúde** do site, do worker, do banco, do Redis e das cópias.
- **`update.sh`** troca a versão sem derrubar o site: qualquer erro antes da troca para tudo, com a versão antiga no ar.
- **`check.sh`** confere a instalação pelo lado de fora, em qualquer hospedagem.
- **Comandos que faltavam para operar:** criar o primeiro negócio com o link do dono, gerar um link de senha nova e devolver à fila tudo o que ela abandonou.
- **Guias:** [instalar e atualizar](DEPLOY.md), [o que fazer quando algo para](RUNBOOK.md) e [o que falta antes do primeiro cliente](GO_LIVE.md). Testes cobram que toda variável esteja explicada e que as consultas do guia de incidentes funcionem.
- **Recusa do que é de mentira:** em produção, o sistema não sobe com IA ou e-mail simulados nem sem `https`.

As telas estão em [ARCHITECTURE](ARCHITECTURE.md#telas); o porquê de cada escolha, em [DECISIONS](DECISIONS.md).

## Como a Fase 6 foi verificada

| O quê | Resultado |
| --- | --- |
| Testes unitários e de integração, com Postgres e Redis reais | 2.119 de 2.119 passam |
| Testes contra o build de produção, na tela do computador e na do celular. A conversa usa o worker empacotado | 278 de 278 passam |
| `npm run eval` com o `fake` | 0 erros críticos em 155 mensagens. Os outros números estão abaixo |

**A pilha de produção,** em uma máquina de testes, com domínio inventado e certificado de uma autoridade de mentira:

| O quê | Resultado |
| --- | --- |
| Instalação do zero, em um comando | todos os serviços de pé e a primeira cópia do banco feita |
| O primeiro negócio: comando, link do dono, cadastros pela tela e uma conversa que termina em "sim" | horário marcado |
| `check.sh` na pilha do guia e em uma hospedagem mal configurada de propósito | 7 de 7 certos na primeira; as 4 falhas acusadas na segunda |
| 200 conexões insistindo sem parar | quem usa o site espera 25 ms em vez de 17. Sem o proxy, espera 1 segundo |
| 200 avisos falsos do WhatsApp, de 4 MB, ao mesmo tempo | a visita mais lenta leva 0,3 segundo. Sem o proxy, 1,1 |
| Versão nova com alguém navegando sem parar | nenhuma visita falha, e a mais demorada espera menos de 2 segundos. Se mudam também as regras do proxy, ele reinicia e recusa visitas por menos de 1 segundo |
| Atualização com variável errada, e com migration que falha | o `update.sh` para e diz o motivo. Nenhuma das 300 visitas feitas enquanto isso falhou |
| Depois da migration que falhou, os dois caminhos do guia: avisar o banco e voltar de versão, ou restaurar a cópia | os dois funcionam, e nada da migration fica no banco |
| Atualização mensal do proxy, do Postgres e do Redis | o site some por dez segundos, e nada se perde |
| Banco, Redis e worker derrubados, um por vez | nada se perde, e tudo volta sozinho |
| Máquina reiniciada | tudo no ar de novo em menos de um minuto |
| Cópia restaurada no mesmo servidor e em outro, com outras senhas | dados, estrutura e permissões iguais, e o dono entra no painel |
| Cópia cortada, ou alguém ainda ligado ao banco | a restauração recusa, e nada muda |
| Link de senha nova, com um intruso dentro do painel | ele sai na hora, e a senha antiga não entra mais |
| Senhas do banco trocadas, como manda o guia | o site e as cópias continuam |
| `TRUSTED_PROXY_COUNT` baixo demais, com dois proxies | a conferência do celular, em GO_LIVE, acusa |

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

**Defeitos que o ensaio encontrou,** todos corrigidos e com teste:

- Atualizar com `docker compose up` derrubava o site antes de saber se as migrations passavam. Daí o `update.sh`.
- Uma migration que falhava no meio deixava parte dela no banco. As novas nascem dentro de uma transação.
- O proxy repetia gravações enquanto o site trocava de versão: uma delas chegou dez vezes. Agora só repete leitura.
- Depois de uma queda do WhatsApp, devolver tudo à fila pedia os IDs, um por um. Agora há `outbox:dead -- --all`.

**Revisão independente.** Um agente só de leitura apontou 15 problemas, e todos foram corrigidos. Os mais sérios:

- Depois de uma migration que falha, o comando de restaurar que estava no guia não rodava.
- Uma restauração interrompida deixava o site com o banco vazio. Agora a cópia entra em um banco à parte, e a troca só acontece no fim.
- Se a cópia do banco falhasse, a seguinte só vinha seis horas depois. Agora vem em cinco minutos.
- Dono que perdesse a senha ficava de fora, e quem a roubasse, dentro. Daí o `password:link`.
- Na primeira hora com o WhatsApp recusando, os comandos do guia diziam que estava tudo bem.
- O proxy, o Postgres e o Redis nunca recebiam correção de segurança.
- Um `https://` a mais no domínio passava na conferência e tirava o site do ar.

A verificação das fases anteriores está nos PRs delas.

## O que não foi testado

- **E-mail de verdade.** Não há provedor: o convite e a senha nova só foram testados com o `fake`, que não envia nada.
- **WhatsApp e IA de verdade.** Continuam simulados: nenhuma mensagem chegou a um telefone, e o prompt nunca rodou em um modelo. A avaliação está pronta e só rodou com o `fake`.
- **Mensagens de clientes de verdade.** As 155 da avaliação foram inventadas e rotuladas pela IA que programou o projeto. Ninguém que atende no balcão as conferiu.
- **Se a Meta aprova os sete modelos de mensagem** como estão.
- **Outros navegadores e aparelhos.** Só Chromium em Linux, em tela de computador e de celular simulada. Nenhum iPhone, Safari ou Firefox.
- **Leitor de tela de verdade.** A auditoria confere nomes, papéis e contraste, mas ninguém ouviu uma página inteira.
- **Um servidor de verdade.** A pilha nunca esteve na internet, e a Let's Encrypt nunca emitiu um certificado para ela.
- **Visitante em IPv6.** O limite por endereço está configurado para ele, mas ninguém chegou por lá.
- **CDN na frente, hospedagem gerenciada e Postgres com pool de conexões.** O guia diz o que muda, sem ter sido seguido.
- **Carga pesada ou contínua.** Só picos de segundos, com servidor, banco e teste na mesma máquina. O tempo em produção depende do servidor.
- **O Dependabot em ação.** O arquivo segue a documentação do GitHub, mas nenhum PR dele foi visto.
- **Os prazos de guarda em meses de uso.** O teste avança a data; ninguém esperou 180 dias. O mesmo vale para a renovação do certificado.

## O que falta

A lista completa, na ordem, está em [GO_LIVE](GO_LIVE.md). De código, só uma coisa: a ligação com o provedor de e-mail que você escolher. Sem ela, em produção ninguém é convidado, e quem esquece a senha depende de um comando de quem cuida do servidor.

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
- **Enxurrada de pedidos.** Quem segura é o proxy de `deploy/`. Em outra hospedagem, sem limite por endereço na frente, 200 conexões insistindo sem parar deixam todas as telas lentas.
- **Ataque de muitos endereços ao mesmo tempo.** O limite é por endereço. Contra isso, só um serviço de proteção na frente.
- **Um servidor só.** Se ele cair, todos os negócios param até voltar. Se ele se perder, some junto o que foi marcado depois da última cópia levada para fora: até sete horas, se elas saem de hora em hora.
- **Troca de versão.** Quem salvava algo naquele segundo vê um erro e precisa tentar de novo.

Limites da privacidade e do custo:

- **Quem foi apagado e volta** é um cliente novo, sem histórico e sem o PARAR que tinha dado.
- **O que a Meta e o provedor de IA guardam** não é apagado daqui. Depende do contrato com cada um.
- **O aviso de conta atacada só aparece no painel.** Quem não entra não o vê.
- **O que passa do teto do dia espera uma pessoa:** aumentar o limite e mandar de novo, em Configurações, Situação.

## Bloqueios

Nenhum para o código. Só quem é dono das contas consegue providenciar, e o que cada uma impede está em [GO_LIVE](GO_LIVE.md#1-o-que-só-você-consegue-providenciar):

- **Um servidor e um domínio.**
- **A conta do WhatsApp na Meta,** com o número de cada negócio, os sete modelos de mensagem aprovados e uma forma de pagamento.
- **Um provedor de e-mail.**
- **Uma chave de API da Anthropic ou da OpenAI,** com um limite de gasto. Sem ela, a IA não pode ser avaliada nem ligada.
- **Política de privacidade, termos de uso e contratos.**
- **O Dependabot ligado no GitHub:** Settings, Advanced Security, "Dependabot alerts" e "Dependabot security updates".
