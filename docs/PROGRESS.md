# Progresso

**Fase atual:** 1, Fundação. Pronta, esperando o merge do PR em `main`.
**Próxima:** 2, Backend da agenda. Começa depois do merge.

| Fase | Situação |
| --- | --- |
| 1. Fundação | concluída em 24/12/2026, aguardando merge |
| 2. Backend da agenda | não iniciada |
| 3. IA, WhatsApp e fila | não iniciada |
| 4. Painel e página pública | não iniciada |
| 5. Qualidade | não iniciada |
| 6. Entrega | não iniciada |

## Fase 1: o que existe

- **Banco:** as 28 tabelas do MVP, com a constraint que impede dois agendamentos no mesmo horário e o isolamento entre negócios em quatro camadas ([DATA_MODEL](DATA_MODEL.md), [ARCHITECTURE](ARCHITECTURE.md#isolamento-entre-negócios)).
- **Login e papéis:** e-mail e senha, sessão revogável, limite de tentativas e a matriz `owner`, `admin` e `staff`.
- **Telas:** login e painel com a agenda do dia, só leitura. Quem é `staff` vê apenas a própria agenda.
- **Barbearia de exemplo:** 3 profissionais, 6 serviços, 24 clientes e duas semanas de agenda em volta do dia de hoje.
- **Base:** ambiente validado na partida, log com correlation ID e sem dado pessoal, `/health`, erros no mesmo formato, CI no GitHub.

## Como foi verificado

| O quê | Resultado |
| --- | --- |
| Testes unitários e de integração, com Postgres e Redis reais | 272 passam, em 26 arquivos |
| Navegador, contra o build de produção (computador e celular) | 32 passam |
| Dez pedidos simultâneos para o mesmo horário, dez vezes | exatamente um grava em cada uma |
| 49 proteções quebradas de propósito, uma por vez | todas acusadas por algum teste |
| README seguido do zero: clone novo, volumes vazios | funciona |
| Partida com variável de ambiente errada | o processo encerra e diz qual é |
| `npm audit` | nenhuma vulnerabilidade conhecida |

### Revisão independente de QA e segurança

Foram 19 achados, nenhum explorável pelas rotas que existem hoje. Os que pediam código foram corrigidos, com teste: trava por agenda, cliente sem telefone, privilégios do negócio sobre canais e vínculos, sessões encerradas ao desativar, regras de papel, limite de login e testes que faltavam. A exceção é o índice de varredura do outbox, que só o worker da Fase 2 vai exercitar. Os que dependem de telas ou do webhook viraram regra escrita no [ROADMAP](ROADMAP.md) e em [DECISIONS](DECISIONS.md#acesso-e-dados-pessoais): convite para a equipe, dono sempre ativo, link antigo reservado, cadastro do número de WhatsApp.

A revisão foi feita antes dessas correções e das telas; ninguém revisou as duas de novo de forma independente.

## O que não foi testado

- **Produção de verdade.** Nada rodou em servidor com HTTPS e proxy na frente. O limite de login por IP depende de `TRUSTED_PROXY_COUNT` certo.
- **Outros navegadores.** Só Chromium, em tamanho de computador e de celular. Safari, Firefox, celular físico e leitor de tela ficaram de fora.
- **macOS e Windows.** Só Linux.
- **Carga.** É da Fase 5.

## O que falta

Tudo o que não está em "o que existe": criar, remarcar e cancelar horário, disponibilidade, lembretes, lista de espera, WhatsApp, IA, inbox, cadastros e página pública. A ordem está no [ROADMAP](ROADMAP.md).

Detalhes conhecidos das telas atuais: a agenda não se atualiza sozinha (é preciso recarregar) e um horário que já passou continua como "Confirmado" até alguém concluí-lo, o que só será possível na Fase 4.

## Bloqueios

Nenhum para a Fase 2.

A Fase 3 será construída e testada com adapters `fake`. Para ligar de verdade, só quem é dono da conta consegue providenciar:

- Acesso ao WhatsApp Cloud API na Meta e os modelos de mensagem aprovados.
- Uma chave de API da Anthropic ou da OpenAI.
