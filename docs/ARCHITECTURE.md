# Arquitetura

## O princípio que organiza tudo

A IA é uma API externa que pode cair, demorar ou inventar. Por isso ela só **interpreta** texto. Quem **decide** é o backend, com regras determinísticas e transação no banco.

| Quem | Faz | Nunca faz |
| --- | --- | --- |
| IA | Identifica intenção, extrai serviço/data/hora, classifica, redige rascunho | Consultar ou escrever no banco, afirmar horário livre, preço ou profissional |
| Backend | Calcula disponibilidade, aplica política, grava, confirma | Executar algo que a IA "pediu" sem validar |
| Pessoa | Assume conversas difíceis, edita rascunhos, opera a agenda | Depender da IA para trabalhar |

## Fluxo de uma mensagem

```mermaid
flowchart TD
    C[Cliente no WhatsApp] -->|mensagem| W[Webhook<br/>valida assinatura<br/>descarta duplicada]
    W -->|mesma transação:<br/>mensagem + evento| DB[(PostgreSQL)]
    DB -->|outbox| Q[[Fila BullMQ / Redis]]
    Q --> WK[Worker<br/>um turno por vez<br/>em cada conversa]
    WK --> K{Palavras-chave<br/>resolvem?}
    K -->|sim| B[Backend da agenda<br/>disponibilidade, política,<br/>resumo e 'sim' do cliente]
    K -->|não| IA[AiProvider<br/>Anthropic ou OpenAI]
    IA -->|desligada ou<br/>fora do ar| N[Menu]
    IA -->|JSON| V{Schema Zod<br/>válido?}
    V -->|não, duas vezes| H[Atendimento humano<br/>inbox com rascunho]
    V -->|sim| D{Confiança e<br/>assunto}
    D -->|alta| B
    D -->|média| P[Pede esclarecimento]
    D -->|baixa ou sensível| H
    B --> R[Resposta via outbox]
    N --> R
    P --> R
    H -->|pessoa revisa e envia| R
    R --> M[MessagingProvider<br/>Meta ou fake]
    M --> C
    H -.-> DEP[Departamentos:<br/>agendamento, financeiro, suporte,<br/>cancelamentos, reclamações]
```

A página pública e o painel entram direto no **backend da agenda**, sem passar pela IA. Os três canais usam o mesmo motor e a mesma proteção contra conflito.

## Processos

| Processo | O que roda | Quando entra |
| --- | --- | --- |
| `web` | Next.js: painel, página pública, API, webhook | Fase 1 |
| `worker` | Processa o outbox (conversas, respostas, lembretes, avisos e lista de espera) e, de hora em hora, apaga o que venceu | Fase 2 |
| PostgreSQL | Fonte da verdade, inclusive de "o que falta enviar" (outbox) | Fase 1 |
| Redis | Filas e limites de requisição. Pode ser perdido sem perder dado | Fase 1 |

É **um único pacote** com dois pontos de entrada, não um monorepo (motivo em [DECISIONS](DECISIONS.md)).

Em produção, os dois saem da mesma imagem, atrás de um proxy que cuida do HTTPS e limita os pedidos de cada endereço. O desenho está em [DEPLOY](DEPLOY.md#o-que-sobe).

## Módulos e fronteiras

```
src/
  app/                    páginas e rotas HTTP (finas)
    painel/               telas da equipe
    agendar/[slug]/       página pública
    api/                  rotas
  components/             interface, uma pasta por assunto
    api/                  como as telas falam com o servidor
    form/, ui/            campos e peças básicas
  lib/                    funções puras: tempo, faixas, formatação, leitura do que se digita
  server/
    platform/             infraestrutura transversal
      config/             variáveis de ambiente validadas
      db/                 withTenant, withSystem
      errors/             AppError e derivados
      http/               molde de rota, origem, IP, correlação, limites
      logging/            pino com correlation ID
      redis/              conexão
      idempotency.ts      pedido repetido não repete a ação
    modules/              regra de negócio
      auth/               login, sessão, papéis, equipe,           F1 → F4
                          convite e senha nova
      health/             checagens de saúde e avisos do painel    F1 → F4
      audit/              quem fez o quê                           F2
      business/           dados, funcionamento, feriados, regras   F4
                          e respostas prontas
      catalog/            serviços, profissionais e quem faz o quê F2 (leitura) → F4
      customers/          cadastro, telefone e PARAR               F2 → F4
      email/              EmailProvider                            F4
      messaging/          MessagingProvider: envio, teto do dia,   F2 → F5
                          webhook
      outbox/             eventos, como são processados e o que    F2 → F4
                          foi abandonado
      public-page/        link público, código por telefone        F2 (API) → F4
      scheduling/         disponibilidade, agendamento, lembrete,  F2
                          bloqueio, turno e lista de espera
      ai/                 AiProvider, prompts, schema de saída     F3
      conversations/      estado da conversa, handoff, inbox       F3 (API) → F4
      privacy/            copiar, apagar e prazos (LGPD)           F5
  worker/                 processo que leva os eventos do outbox   F2
                          e apaga o que venceu
evals/                    avaliação da IA: mensagens, pontos       F5
                          e relatórios
deploy/                   produção: serviços, proxy, cópias do     F6
                          banco, atualização e conferência
```

Regras, cobradas pelo ESLint:

- `server` e `worker` não importam Next nem React: os dois processos usam o mesmo código.
- `components` não importa `server`.
- Só `server/platform/db` enxerga o cliente Prisma e o driver do Postgres.

O ESLint vê o `import` do topo do arquivo, com `@/` ou caminho relativo. Um `import()` no meio do código escapa dele, mas não do banco, que nega qualquer consulta fora de `withTenant` e `withSystem`.

## Isolamento entre negócios

Quatro camadas. Esquecer um filtro, ou o próprio `withTenant`, não vaza dado:

1. **Código.** Toda função recebe o tenant do usuário autenticado e filtra por `tenantId`. O tenant nunca vem do corpo da requisição.
2. **Row Level Security.** `withTenant` abre a transação, assume o papel `agendaia_tenant` e fixa o tenant. Consulta sem filtro devolve só as linhas daquele negócio.
3. **Chaves estrangeiras compostas.** `(tenant_id, professional_id)` referencia `(tenant_id, id)`: o banco recusa agendamento do negócio A com profissional do B.
4. **Falha barulhenta.** O usuário de banco do app não tem privilégio próprio. Consulta fora de `withTenant`/`withSystem` dá "permission denied", não resultado vazio.

**O que elas não corrigem é o tenant errado na entrada:** se o código passar a `withTenant` um ID vindo de fora, o banco obedece. Por isso o tenant só pode sair da sessão, do link público (o slug no endereço), do próprio evento do outbox ou, no webhook, do número que recebeu a mensagem, que o negócio não consegue cadastrar sozinho.

`withSystem` existe para o que acontece antes de se saber o tenant: login, sessão, link público, webhook e varredura do outbox. O papel `agendaia_system` enxerga `users`, `sessions`, `memberships` e `tenants`; dos números de WhatsApp, só de quem são e se estão ligados; do outbox, só qual evento pegar (negócio, situação, prazo e ordem). Não lê cliente, agendamento, conversa nem o conteúdo de um evento.

## Autenticação e papéis

- E-mail e senha, com Argon2id. Sem serviço externo.
- Sessão é um token aleatório de 256 bits em cookie `HttpOnly`, `SameSite=Lax` e `Secure` em produção. O banco guarda só o SHA-256 dele, então vazar a tabela não permite entrar.
- Expira com 7 dias sem uso ou 30 dias no total. Suspender o negócio barra o acesso na requisição seguinte.
- Desativar a pessoa ou o vínculo, ou trocar a senha, encerra as sessões no banco. Reativar depois não devolve o acesso a um aparelho perdido. Quem estava entrando com a senha antiga no instante da troca fica de fora: o login reconfere a senha na transação que abre a sessão.
- Login limitado por e-mail + IP e por IP. Senha errada e e-mail inexistente recebem a mesma resposta, e os dois pagam o custo de conferir uma senha: nem o texto nem o tempo revelam quem tem conta.
- Quem ataca uma conta a partir de muitos endereços escapa desses limites. A conta não é trancada: a pessoa é avisada no painel ([decisão 71](DECISIONS.md#71-conta-atacada-avisa-não-tranca)).
- **Só roda o nosso script.** `src/proxy.ts` sorteia um nonce por visita e o manda na política de conteúdo (`platform/http/content-policy.ts`). O layout da raiz espera o pedido, porque só assim o HTML leva o nonce ([decisão 70](DECISIONS.md#70-política-de-conteúdo-com-um-nonce-por-visita)).
- Requisição que altera dados com `Origin` de outro site é recusada (CSRF).
- Uma pessoa pode ter vínculo com mais de um negócio, com papel diferente em cada um. Trocar de negócio leva a sessão para o outro, com token novo e o prazo que ela já tinha.
- **Entrar na equipe é por convite,** e a senha esquecida se troca por link ([decisão 53](DECISIONS.md#53-convite-e-senha-nova-vão-por-um-link-de-uso-único)). Os dois valem uma vez. Quem perde o direito de convidar faz vencer os convites que mandou.
- **Sempre sobra um dono ativo.** Quem muda papel ou desativa alguém trava antes todos os donos do negócio, sempre na mesma ordem: dois que se rebaixassem ao mesmo tempo o deixariam sem nenhum. Ninguém muda o próprio papel nem se desativa.
- Quem perde o acesso deixa as conversas que atendia, e elas voltam a esperar pela equipe.

| Permissão | `owner` | `admin` | `staff` |
| --- | :---: | :---: | :---: |
| Ver e alterar a própria agenda | sim | sim | sim |
| Ver a agenda de todos | sim | sim | só com permissão |
| Alterar a agenda de todos | sim | sim | não |
| Serviços, profissionais e horários | sim | sim | não |
| Dados e políticas do negócio, envios que não chegaram | sim | sim | não |
| Equipe do painel | sim | sim | não |
| Cadastro de clientes | sim | sim | não |
| Inbox de atendimentos | sim | sim | não |
| Configurações da IA | sim | sim | não |
| Gerenciar outros donos | sim | não | não |
| Exportar e excluir dados de clientes (LGPD) | sim | não | não |

A fonte é `src/server/modules/auth/permissions.ts`; o teste ao lado trava a matriz.

## Como um horário é marcado

Painel, página pública e conversa usam o mesmo caminho (`scheduling/book.ts`), em uma transação:

1. **É pedido repetido?** Uma `Idempotency-Key` já usada devolve o agendamento que ela criou.
2. **Trava as agendas** de quem pode atender. Pedidos para profissionais diferentes não esperam um pelo outro.
3. **Só então lê a agenda,** o serviço e quem o executa, que podem ter mudado durante a espera, e confere o horário no motor: funcionamento, feriados, turnos, pausas, bloqueios, agendamentos e os intervalos de antes e depois. O cliente segue ainda a grade do negócio e a antecedência do serviço; a equipe encaixa em qualquer minuto livre do expediente. Sem profissional escolhido, vai para quem tem o dia mais vazio.
4. **Grava tudo junto:** agendamento, lembretes, auditoria e eventos do outbox. Ou fica tudo, ou não fica nada.
5. **Não deu?** Responde 409 `slot_unavailable` com até cinco horários livres próximos, buscados até uma semana antes ou depois.

A [constraint do banco](DATA_MODEL.md#a-constraint-que-impede-conflito) continua por baixo. Um caminho novo que esqueça a trava ainda não grava dois atendimentos no mesmo horário.

- **Quem pede de novo o horário que já é seu,** com o mesmo profissional, recebe o mesmo agendamento, no link e na conversa, até com outra chave ([decisão 37](DECISIONS.md#37-idempotency-key-obrigatória-em-tudo-o-que-cria)).
- **Remarcar** segue os mesmos passos com o horário antigo já liberado dentro da transação: dá para empurrar em 15 minutos um atendimento de uma hora. Se o novo não couber, o antigo continua valendo.
- **Cancelar e remarcar têm prazo** para o cliente (`tenant_settings`, duas horas por padrão). A equipe não tem.
- **Tudo o que muda quando dá para atender** também trava a agenda e, se puder ter aberto horário, avisa a lista de espera: bloqueio, turno, funcionamento, dia fechado, fuso, regras, serviço e quem o executa (`scheduling/working-time.ts`). O que já estava marcado continua de pé: a resposta lista os atingidos em `affected`, e a equipe resolve um por um na própria tela (`agenda/affected-list.tsx`).
- **Confirmar, concluir e marcar falta** é da equipe. O desfecho só existe depois de o atendimento começar e pode ser corrigido, inclusive a hora em que terminou (`scheduling/outcome.ts`). A falta e o concluído que terminou antes devolvem à agenda o que sobrou do horário.

**Ordem das travas.** Para duas transações nunca esperarem uma pela outra, todas pedem na mesma ordem: chave de idempotência, agendas (`lockAgendas` as ordena), vínculo de quem atende, cliente, agendamento, espera e, por último, a conversa e as mensagens dela. Dois clientes vão na ordem do ID. Quem só libera horário, como cancelar, recusar uma oferta ou sair da espera, não trava a agenda.

O cliente vem antes do que é dele por causa de quem junta dois cadastros da mesma pessoa: segura os dois e só então passa o resto de um para o outro. `lockAppointment`, `lockEntry`, `lockConversation` e `lockOpenConversation` já o travam primeiro. Se o cadastro virou outro durante a espera, a trava que chega é a do que sumiu. Nesse caso `withTenant` desfaz a transação e a roda de novo, e ela trava o que ficou. Por isso `authorize` confere o dono depois da trava, mesmo que já o tenha conferido antes: o "sim" de quem acabou de virar outro cadastro não vale em nome do que sumiu, e a conversa recomeça o turno com o que ficou.

Se ainda assim duas transações se travarem, o banco desfaz uma delas, e o log avisa: "impasse entre duas transações". Marcar, remarcar, aceitar uma vaga e receber uma mensagem tentam de novo na hora; a fila, em segundos. É sempre um defeito nosso, e por isso todo teste com banco falha quando acontece, mesmo que a segunda tentativa dê certo (`tests/support/deadlocks.ts`).

### Lista de espera

- **Entra** quem não encontrou horário no período que queria. Se houver um livre, a resposta o mostra em vez de pôr a pessoa na fila. Pelo link, são até cinco esperas abertas por cliente.
- **Horário que abre** (cancelamento, remarcação, bloqueio removido, turno novo) vira evento. O worker oferece a cada pessoa, por ordem de chegada, o primeiro horário que serve a ela e que ninguém mais está avaliando.
- **A oferta não reserva o horário.** Aceitar passa pelos cinco passos acima: quem confirma primeiro leva. Quem perde volta para a lista e pode receber o mesmo horário, se ele abrir de novo.
- **Recusada ou sem resposta,** a oferta passa ao próximo. Quem não quis continua esperando e não recebe de novo o que se sobrepõe a ela, com o mesmo profissional, nem por outro serviço que também espere.
- **O aviso não saiu?** Não conta como recusa. O horário passa aos outros e, se ninguém o quiser, volta a quem não soube dele.
- **De madrugada, ninguém recebe oferta.** O horário que abre entre 22h e 8h espera o silêncio acabar. Cada negócio tem o seu em `tenant_settings`.
- **Sai** quem marca por conta própria um horário que servia, quem desiste, quem responde PARAR, quem não tem como receber mensagem, quem deixa três avisos seguidos sem resposta e quem chega ao fim do período.

## Outbox e worker

O que precisa acontecer depois de uma mudança vira uma linha em `outbox_events`, na mesma transação da mudança. O worker lê essa tabela a cada segundo.

| Evento | Quando fica pronto | O que o worker faz |
| --- | --- | --- |
| `reminder.due` | Na hora de cada lembrete | Confere se ainda faz sentido e envia |
| `conversation.received` | Assim que o cliente escreve | Um turno da conversa: entende, decide e grava a resposta |
| `message.queued` | Assim que há uma resposta, do robô ou da equipe | Envia |
| `appointment.changed` | Assim que a equipe marca, remarca ou cancela | Avisa o cliente, se ainda for verdade e o horário não tiver passado |
| `delivery.failed` | Quando a Meta diz que não entregou o que tinha aceitado | Marca a mensagem, desfaz o que o envio deu como certo e leva o evento original a `dead` |
| `agenda.released` | Assim que algo deixa de ocupar a agenda, fora do horário de silêncio | Oferece o horário a quem espera |
| `waitlist.offered` | Assim que a oferta é criada | Avisa o cliente e anota que o aviso saiu |
| `waitlist.offer_expired` | No prazo da oferta | Encerra e passa ao próximo |
| `waitlist.returned` | Quando uma oferta acaba sem agendamento, fora do horário de silêncio | Procura outro horário em todo o período da pessoa |
| `waitlist.entry_expired` | No fim do período desejado | Encerra a espera |

- **O Postgres é a fonte da verdade.** A fila do BullMQ só divide o trabalho entre workers. Perder o Redis inteiro não perde evento: a varredura seguinte enche a fila de novo.
- **Posse com prazo.** Quem pega um evento tem 60 segundos para concluí-lo. Se morrer no meio, o prazo vence e outro worker assume.
- **No banco, uma vez só.** Os efeitos entram na transação que conclui o evento, e ela só passa para quem ainda tem a posse.
- **Uma de cada vez, na ordem.** Eventos com a mesma `ordering_key` esperam o anterior terminar. É assim que uma conversa tem um turno por vez e a segunda resposta não sai antes da primeira.
- **No envio, ao menos uma vez.** A Meta não descarta mensagem repetida, então quem cuida disso somos nós. Aceito o envio, `sent_at` fica no evento, e nenhuma tentativa o repete. Se o processo morrer antes de anotar, quem anota é o aviso de entrega da Meta, que devolve a nossa chave. Só sai duas vezes se a nova tentativa chegar antes do aviso.
- **Falhou?** Tenta de novo em 10 segundos, dobrando a espera até 10 minutos. São 12 tentativas, cerca de uma hora. Depois o evento vira `dead`, com erro no log.
- **Não adianta insistir?** Número sem WhatsApp, modelo não aprovado ou janela de 24 horas fechada vão direto a `dead` (`messaging/whatsapp/error-codes.ts`).
- **Não chegou, a equipe vê.** O painel avisa no menu e lista em Configurações, Situação, tanto o que a fila abandonou quanto o que a Meta aceitou e depois não entregou. `npm run outbox:dead` lista o de todos os negócios.
- **Tentar de novo não manda coisa velha.** Quem processa confere tudo outra vez. Uma resposta de conversa só sai se ainda for a última palavra; a do robô, só por duas horas, o tempo em que ele lembra do que perguntou. O aviso de cancelamento não sai se, depois dele, a pessoa foi marcada de novo para a mesma hora.

A mensagem é montada na hora de enviar, com os dados daquele momento. Lembrete de horário cancelado, oferta já respondida e negócio suspenso não geram envio.

Antes de cada modelo, que é pago, o envio usa uma vez do teto diário do negócio (`messaging/daily-limit.ts`) e a devolve se a mensagem não sair. Outra tentativa do mesmo evento, no mesmo dia, não usa outra. Acabou o dia, o evento vai direto a `dead`, com o motivo ([decisão 68](DECISIONS.md#68-teto-diário-de-mensagens-pagas-contado-no-banco)).

### Limpeza

Ao subir e de hora em hora, o worker apaga o que venceu (`privacy/clean-up.ts`): texto das conversas, cadastros sem uso, códigos, chaves, sessões, convites, eventos concluídos e logins sem vínculo. Os prazos de cada coluna estão em [DATA_MODEL](DATA_MODEL.md#dados-pessoais-lgpd).

- **Em lotes, cada um na sua transação.** Linha que alguém está usando fica para a volta seguinte, e dois workers podem limpar juntos.
- **Um negócio com problema não segura os outros.** O erro vai para o log, com o ID do negócio.
- **O que ainda está em curso, o banco não deixa apagar,** mesmo que a conta do prazo esteja errada.

## Como uma conversa funciona

Cada evento `conversation.received` é um **turno**: o worker lê tudo o que o cliente escreveu e ainda não teve resposta, decide e grava o que responder (`conversations/turn.ts`). Decidir pode levar segundos, por causa da IA, e por isso acontece fora de transação. Na hora de gravar, a conversa é travada e comparada com a que foi lida. Se nesse meio-tempo a equipe mexeu nela, um lembrete saiu ou o cadastro do cliente virou outro, o turno recomeça.

Com um aviso saindo para a mesma pessoa, o turno espera dez segundos: o que ela escreveu pode ser a resposta a ele.

A decisão segue esta ordem e para na primeira que servir:

1. **PARAR e RECEBER,** que valem até com a equipe no atendimento ou com a conversa já encerrada.
2. **A equipe está cuidando?** O robô se cala. Só responde a MENU, enquanto ninguém assumiu, e ao SIM ou NÃO de um lembrete ou de uma vaga que acabou de sair.
3. **Assunto sensível** (saúde, cobrança, reclamação) vai para a equipe, com ou sem IA.
4. **SIM ou NÃO** a uma pergunta. Se parece ser a um lembrete ou a uma vaga que ficou para trás, o robô mostra a pergunta de novo, com "Só para eu não errar:", e espera outra resposta. Se a equipe mudou o horário depois do lembrete, a pergunta dele já não conta, e a resposta é ao aviso da mudança.
5. **Palavras-chave:** menu, número da lista, serviço, profissional, dia e hora, e o que o negócio ensinou: endereço, pagamento e respostas prontas (`conversations/facts.ts`). "Corte amanhã às 15h" e "tem estacionamento?" se resolvem aqui.
6. **IA,** para o que sobrou.
7. **Sem IA,** o assunto que der para reconhecer no meio da frase.

Não bastou? O robô pede para repetir e mostra o que estava em aberto. Na segunda vez seguida, chama a equipe.

- **"Às 8" e "1h30" não dizem a metade do dia.** Decide a primeira pista que só serve para uma delas: estar na lista mostrada, cair com o negócio aberto, ser perto de um horário da lista ou do expediente. Sem pista, das 7h às 11h é de manhã, e o resto, à tarde ou à noite. A hora que a IA leu passa pela mesma conferência, porque ela não sabe quando o negócio atende.
- **Um número escolhe da lista que a pessoa viu.** Escrito antes de a última pergunta chegar, ou citando uma lista antiga, não escolhe nada: o robô mostra a pergunta de novo, sem contar como não entendida.
- **Depois do "não" a um resumo, o pedido continua.** "Outro dia", "às 16h" ou outro nome mudam só aquilo, e o resto fica como a pessoa tinha escolhido. "Não, obrigado" encerra.
- **Depois de a equipe cancelar, "remarcar" é marcar outro.** O aviso convida a isso, e o robô não mexe nos outros horários que a pessoa tenha. Se ela marcou outro depois do aviso, é dele que ela fala.
- **Palavra conhecida no meio de uma frase maior** recebe a resposta dela, mas conta como não entendida. Se não era isso que a pessoa perguntou, insistir a leva à equipe.
- **Preço, horário e resposta pronta** que ela acabou de ler saem mais uma vez, e na terceira quem responde é a equipe: a mesma resposta não se repete para sempre.
- **Assunto que o negócio deixou com a equipe** vai para ela, seja a palavra ou a IA que o reconheça, mesmo que a pergunta venha junto de um pedido ("queria marcar amanhã, vocês aceitam pix?"). Só citar não conta. Cobrança e reclamação vão sempre, e por isso nem aparecem entre o que o robô pode resolver sozinho.

### O "sim" que autoriza a gravar

`carryOut`, em `answers.ts`, é o único lugar da conversa que muda a agenda. Ele só roda quando:

- **Tudo o que a pessoa escreveu diz "sim".** Quem lê é código, nunca a IA. "Ok", "beleza" e 👍 não contam: o robô pergunta de novo.
- **O "sim" é àquela pergunta:** a mensagem que a pessoa citou ou, sem citar nenhuma, a última que já tinha chegado a ela.
- **Deu tempo de ler, se ela não esperava a pergunta.** Um lembrete, uma vaga ou o que o robô pergunta logo depois de outro "sim" só aceita a resposta escrita pelo menos cinco segundos depois: quem manda "sim" duas vezes seguidas não respondeu às duas.
- **A pergunta está no prazo:** duas horas para um resumo, até o horário para um lembrete, até o vencimento para uma vaga.

Vale o que estava na pergunta: serviço, profissional, horário e preço. Quem grava é o mesmo código do painel e da página pública, que confere tudo de novo. Se o horário foi ocupado ou o preço mudou, nada é gravado, e a pessoa recebe as alternativas ou o resumo novo.

O agendamento e o "Marcado: …" entram na mesma transação, que também confere se a conversa ainda é a que foi lida. Se o worker morre no meio ou alguém da equipe assume naquele instante, valem os dois ou nenhum: ninguém fica com um horário sem saber.

### Quem atende

```mermaid
stateDiagram-v2
    [*] --> automated : o cliente escreve ou recebe um aviso
    automated --> waiting_human : o robô chama a equipe
    waiting_human --> automated : o cliente responde MENU
    automated --> human : alguém assume ou responde
    waiting_human --> human : alguém assume ou responde
    waiting_human --> automated : a equipe devolve
    human --> automated : a equipe devolve
    human --> waiting_human : quem atendia perdeu o acesso
    automated --> closed : a equipe encerra
    waiting_human --> closed : a equipe encerra
    human --> closed : a equipe encerra
```

- **O robô chama a equipe** quando o cliente pede, o assunto é sensível ou o negócio não quer automatizá-lo, a IA tem pouca certeza ou devolve saída inválida, não entendeu duas vezes seguidas, já respondeu 30 vezes em uma hora ou a resposta não saiu. O motivo fica na auditoria e aparece na conversa. O painel avisa em todas as telas de quem cuida da caixa de entrada.
- **Rascunho.** A resposta que a IA sugeriu espera a revisão e só sai se alguém mandar. Enviada sem mudar nada, conta como da IA, com o nome de quem aprovou. Editada, é de quem editou. Se o cliente escreve de novo, ela some: respondia a outra coisa.
- **Quem responde assume a conversa.** Dela em diante, só a equipe a encerra ou devolve. Responder, encerrar e devolver exigem ter visto a última mensagem: se chegou outra, 409 `unseen_message`.
- **Assumida e sem resposta, também avisa:** na hora para quem a assumiu e, passados dez minutos, para todos que cuidam da caixa de entrada.
- **Passadas 24 horas** da última mensagem do cliente, o WhatsApp não entrega texto livre: 409 `reply_window_closed`.
- **Encerrada, acabou.** Quem escreve de novo começa outra conversa, com o robô.

### Avisos e cadastros

- **Lembrete, vaga e mudança de horário entram no histórico.** Se perguntam algo, é a eles que o próximo SIM ou NÃO responde, e depois o robô volta ao que a pessoa estava marcando. Se a Meta avisa que o lembrete não chegou, o horário deixa de esperar confirmação.
- **PARAR** cala lembretes, vagas e o aviso de horário marcado. Mudança e cancelamento feitos pela equipe continuam avisando, para ninguém perder a viagem.
- **Quem escreveu** é reconhecido pelo telefone, já com o nono dígito, pelo ID que a Meta dá à pessoa ou pelos dois. Quando os dois chegam juntos e eram de cadastros separados, eles viram um só (`customers/merge-customers.ts`), e o PARAR dado em qualquer um dos dois continua valendo. O robô nunca exige telefone.

## Telas

| Endereço | O que é | Quem abre |
| --- | --- | --- |
| `/painel` | O dia: horários, quem falta confirmar, faltas e ocupação de cada profissional | todos |
| `/painel/agenda` | Quadro por profissional, de dia ou de semana. Marca, remarca, cancela, bloqueia e diz como o atendimento terminou | todos |
| `/painel/atendimentos` | Conversas: por que o robô chamou, sugestão da IA, responder, assumir, devolver e encerrar | dono e administração |
| `/painel/clientes` | Busca, cadastro, histórico e PARAR | dono e administração |
| `/painel/servicos`, `/painel/profissionais` | Cadastros, com turnos e pausas | dono e administração |
| `/painel/configuracoes` | Negócio, funcionamento, regras, equipe, robô, respostas prontas, WhatsApp e lembretes, situação | dono e administração |
| `/painel/configuracoes/privacidade` | Por quanto tempo guardar conversas e cadastros | dono |
| `/agendar/{slug}` | Página pública: marcar | qualquer pessoa |
| `/agendar/{slug}/horarios` | Ver, remarcar e cancelar os próprios horários | quem confirmou o telefone |
| `/login`, `/esqueci-a-senha`, `/redefinir-senha`, `/convite` | Acesso | qualquer pessoa |

- **Lê no servidor, grava pela API.** A página chama os módulos direto, dentro de `<Suspense>`, e o navegador recebe primeiro o esqueleto. Tudo o que grava passa por `useRequest` (`components/api/`), que segura o clique duplo, repete a mesma `Idempotency-Key` enquanto o pedido é o mesmo, põe cada erro ao lado do campo e, no fim, atualiza a página.
- **Internet lenta não prende ninguém.** A espera pela resposta fica fora das transições do React: dentro de uma, nenhum link da tela abriria até ela chegar. Se algo não foi salvo e a pessoa já está em outra tela, um aviso diz o quê e fica até alguém fechar. Na página pública, só até ela mudar de página: o aparelho pode passar a outra pessoa.
- **Formulário manda só o que a pessoa mudou** (`components/form/edits.ts`). Uma tela aberta há tempo não desfaz o que outra gravou, e o campo em que ninguém mexeu acompanha o servidor.
- **Cada pedido do painel diz de quem é a tela,** em `x-member-id`. Se em outra aba a pessoa trocou de negócio ou de conta, o servidor responde 412 `session_changed`, nada é gravado e a tela pede para recarregar.
- **A tela não decide.** O que cada papel vê, se um horário serve e o que ainda dá para mudar vêm do servidor. Página de quem não tem permissão aparece como se não existisse. O código HTTP é 200, e não 404: o esqueleto já saiu quando o servidor descobre quem pediu.
- **A hora é a do negócio,** não a do aparelho. O fuso vai do servidor para cada tela que mostra ou pede uma hora.
- **O Next guarda escondidas as últimas páginas,** com o que foi digitado nelas. Por isso sair, trocar de negócio e "Não é você?" recarregam ou limpam a aba, e o que não foi salvo em um formulário some quando se sai da página. Só a resposta a um cliente fica guardada na aba, até sair ou ser enviada.
- **Atualiza sozinha.** De quanto em quanto tempo está na [decisão 58](DECISIONS.md#58-as-telas-perguntam-de-tempos-em-tempos-se-algo-mudou).
- **Versão nova no ar recarrega a página aberta,** mas espera quem está com um cadastro pela metade, um diálogo aberto, um pedido a caminho ou um aviso do que não foi salvo (`api/version.ts`). A resposta pela metade e o que se escolheu na página pública voltam depois dela. A versão nasce no build, e a API a repete em `x-app-version`. Quem fizer mais de um build da mesma versão define `APP_VERSION` igual em todos.

## API

Toda rota passa pelo mesmo molde: origem, quem pode entrar, limite, dados validados por Zod e erro no formato `{ error: { code, message, correlationId } }`.

**Painel** (`/api`), com sessão. O alcance de cada papel é decidido em `scheduling/access.ts`.

| Rota | Faz |
| --- | --- |
| `GET /availability` | Horários livres de um serviço, até 31 dias por consulta |
| `GET` e `POST /appointments`, `GET /appointments/{id}` | Lista a agenda; marca; detalha |
| `GET /appointments/{id}/openings` | Para onde ele pode ir. O horário que ocupa conta como livre |
| `POST /appointments/{id}/reschedule` e `/cancel` | Remarca; cancela |
| `POST /appointments/{id}/confirm`, `/complete` e `/no-show` | Confirma a presença; conclui, na hora prevista ou antes; marca falta |
| `GET` e `POST /time-blocks`, `DELETE /time-blocks/{id}` | Bloqueios |
| `GET` e `POST /waitlist`, `DELETE /waitlist/{id}` | Lista de espera |
| `GET /alerts` | Quantas conversas esperam pela equipe, quantas alguém assumiu e estão sem resposta, quantos envios não chegaram e o que o teto do dia já não deixa sair (tudo ou só os códigos), tudo nulo para quem não cuida disso. E, para qualquer um, se a própria conta está sob ataque |

**Cadastros e configurações** (`/api`), só para dono e administração. As listas não têm rota: a página as lê no servidor.

| Rota | Faz |
| --- | --- |
| `POST /services`, `PATCH /services/{id}` | Serviço, com quem o executa |
| `POST /professionals`, `PATCH /professionals/{id}` | Profissional, com o que ele faz |
| `GET` e `PUT /professionals/{id}/schedule` | Turnos e pausas da semana |
| `PATCH /business/profile`, `/policies` e `/ai` | Dados, regras e robô |
| `PUT /business/slug`, `/hours` e `/reminders` | Link público, funcionamento e lembretes |
| `POST /business/closures`, `DELETE /business/closures/{id}` | Dia fechado |
| `POST /business/answers`, `PATCH` e `DELETE /business/answers/{id}` | Respostas prontas |
| `PUT /business/channels/{id}` | Liga e desliga o número de WhatsApp |
| `GET /customers`, `PATCH /customers/{id}`, `PUT /customers/{id}/notices` | Busca; corrige o cadastro; liga e desliga os avisos |
| `POST /customers/{id}/export`, `DELETE /customers/{id}` | Só o dono: baixa uma cópia dos dados; apaga |
| `PATCH /business/privacy` | Só o dono: por quanto tempo guardar |
| `PATCH /team/{id}` | Papel, profissional ligado e acesso |
| `POST /team/invites`, `POST /team/invites/{id}/resend`, `DELETE /team/invites/{id}` | Convida; reenvia; cancela |
| `POST /stuck-events` | Tenta de novo ou deixa para lá o que a fila abandonou |

`PATCH` leva só o que mudou. Das listas de marcar (quem faz o serviço, o que o robô resolve sozinho), leva o que entra e o que sai. `PUT` troca o valor ou a lista inteira.

**Acesso** (`/api/auth`).

| Rota | Faz |
| --- | --- |
| `POST /login`, `POST /logout`, `GET /me` | Entra; sai; diz quem está logado |
| `POST /switch` | Leva a sessão para outro negócio da mesma pessoa |
| `POST /password-reset` e `/password-reset/confirm` | Pede o link; troca a senha |
| `POST /invite` e `/invite/accept` | Mostra de quem é o convite; aceita |
| `DELETE /attack-warning` | "Já vi": apaga o aviso de conta atacada |

**Página pública** (`/api/public/{slug}`), sem cadastro. De `/appointments` em diante, exige telefone confirmado.

| Rota | Faz |
| --- | --- |
| `GET /` | O negócio e os serviços que dá para marcar |
| `GET /availability` | Horários que o cliente pode marcar |
| `POST /verifications` e `/verifications/{id}/confirm` | Manda o código; confere e abre a visita |
| `DELETE /visit` | "Não é você?": encerra a visita |
| `GET` e `POST /appointments`, `GET /appointments/{id}/openings`, `POST /appointments/{id}/reschedule` e `/cancel` | Os próprios horários. Marcar leva o preço que a pessoa viu |
| `GET` e `POST /waitlist`, `DELETE /waitlist/{id}` | A própria espera |
| `POST /waitlist/offers/{id}/accept` e `/decline` | Responde a uma oferta. Aceitar também leva o preço |

**Caixa de entrada** (`/api/conversations`), só para dono e administração.

| Rota | Faz |
| --- | --- |
| `GET /` | As abertas, de 50 em 50, filtradas por `status`, `category` e `priority`. As que esperam pela equipe vêm por prioridade; as outras, da mais recente à mais antiga |
| `GET /{id}` | Histórico em páginas, por que o robô chamou, rascunho, até quando dá para responder e a última mensagem recebida |
| `POST /{id}/messages` | Responde ao cliente e assume a conversa. É também por onde sai o rascunho |
| `POST /{id}/take` | Assume |
| `POST /{id}/release` e `/close` | Devolve ao robô; encerra |

Responder, devolver e encerrar levam `lastReceivedId`, a última mensagem que a pessoa viu.

**WhatsApp** (`/api/webhooks/whatsapp`), só para a Meta: `GET` confirma o endereço, e `POST` recebe os avisos, com assinatura. Sem uma no formato certo, o corpo nem é lido. O que não é de ninguém (número desconhecido ou desligado, negócio suspenso) também recebe 200, para a Meta não insistir. Se algo não pôde ser guardado, a resposta é 500, e ela repete o aviso inteiro por até sete dias: o que já tinha entrado não entra de novo.

Marcar, remarcar, bloquear, entrar na espera, aceitar oferta, confirmar o código do celular, responder a um cliente, convidar e criar serviço, profissional, dia fechado ou resposta pronta exigem o cabeçalho `Idempotency-Key`: quem chama gera uma chave por intenção e a repete se precisar tentar de novo. Ela vale 24 horas e, no link, acompanha o telefone: confirmar de novo no meio do pedido não o repete. As outras ações não precisam: repetidas, não mudam mais nada. Algumas respondem como na primeira vez; recusar uma oferta já respondida dá 409, e remover um bloqueio que não existe mais, 404.

### Quem é o cliente na página pública

- Um código de seis dígitos chega ao telefone, vale 10 minutos e aceita cinco palpites. O banco guarda só o hash, e o código não passa pelo outbox.
- Acertar abre uma visita de uma hora, em cookie `HttpOnly` próprio de cada negócio. O banco guarda só o SHA-256 dele. O código vale uma vez; o mesmo pedido, repetido, abre a mesma visita.
- A visita dá acesso ao que é daquele telefone naquele negócio. O que é de outra pessoa responde 404, como se não existisse.

### Limites

| O quê | Por | Quanto |
| --- | --- | --- |
| Painel | pessoa no negócio | 600 por minuto |
| Página pública, leitura | IP | 300 por minuto |
| Página pública, escrita | IP | 60 a cada 15 minutos |
| Códigos enviados | telefone | 5 por hora, sem contar os que não saíram |
| Códigos enviados | IP | 20 a cada 15 minutos |
| Mensagens pagas | negócio | 500 por dia. Cada um muda o seu, de 10 a 10.000. Os códigos vão até a metade |
| Pedidos de senha nova | conta | 5 por hora |
| Pedidos de senha nova | IP | 20 por hora |
| Trocar a senha pelo link | IP | 30 a cada 15 minutos |
| Abrir ou aceitar convite | IP | 30 a cada 15 minutos |
| Convites enviados, contando os reenvios | negócio | 30 por hora |
| Esperas abertas, para quem entra pelo link | cliente | 5 |
| Horários futuros, para quem marca pelo link ou pela conversa | cliente | 10 |
| Avisos do WhatsApp com assinatura errada | IP | 30 por minuto |
| Chamadas à IA | conversa | 60 a cada 24 horas |
| Respostas do robô | conversa | 30 por hora |
| Respostas prontas | negócio | 50, com até 10 palavras cada |
| Endereços do link público, contando os antigos | negócio | 5 |

O de horários futuros é aproximado: pedidos simultâneos para profissionais diferentes podem passar um pouco dele.

Estes protegem senha, telefone e custo. Quem protege a máquina é o proxy, que recusa antes de o pedido chegar ao site: 20 por segundo em cada endereço, com folga para 200 de uma vez. Arquivos e avisos do WhatsApp têm limites próprios, em [`deploy/proxy.yml`](../deploy/proxy.yml).

## O que acontece quando algo cai

| Falha | Comportamento | Fase |
| --- | --- | --- |
| IA fora, lenta ou com defeito | Duas tentativas de até 15 segundos. Depois de cinco falhas seguidas, o worker para de chamá-la por um minuto. A conversa segue pelas palavras-chave e pelo menu | 3 |
| IA devolve JSON inválido | Registra em `ai_runs`, tenta de novo e, na segunda, chama a equipe. Nada é gravado na agenda | 3 |
| Redis fora | Painel e página pública seguem. Os limites passam para a memória do processo. Eventos esperam no outbox | 1 (login), 2 |
| WhatsApp fora | O evento fica no outbox e é tentado de novo por cerca de uma hora; depois vira `dead`. O código por telefone falha na hora, com aviso | 2 (mecanismo), 3 (Meta) |
| Mensagens pagas do dia acabaram | Lembrete, vaga e aviso vão para Situação e saem se alguém aumentar o limite e mandar de novo. A página pública diz que não há mais códigos. As respostas da conversa continuam | 5 |
| E-mail fora | O convite fica na lista da equipe, com o aviso de que o e-mail não saiu, e dá para reenviar. Quem pediu senha nova pede de novo | 4 |
| Internet de quem usa a tela | O pedido desiste em 20 segundos, sem travar o resto da tela, e diz como tentar de novo. A mesma chave impede que a segunda tentativa repita a primeira | 4 |
| Worker fora | Conversas, lembretes e ofertas atrasam, sem se perder. `/health` e a página Situação acusam quando um evento passa de um minuto parado | 2, 4 |
| Worker morre no meio | O prazo do evento vence e outro worker o retoma. No banco nada se repete. A mensagem que já tinha saído só vai de novo se a Meta não avisar antes que a recebeu | 2, 3 |
| Dois clientes no mesmo horário | Um fica com ele. Os outros recebem alternativas | 1 (constraint), 2 |
| Banco sobrecarregado | Quem espera mais de dois segundos por uma conexão recebe 503 e pode tentar de novo com a mesma chave | 2 |
| Banco fora | `/health` responde 503. O webhook responde 500, e a Meta manda de novo o que não entrou. O site volta sozinho com o banco | 1, 3 |
| Troca de versão | Quem abre uma página espera cerca de um segundo. Quem salvava naquele instante vê um erro, e tentar de novo não repete nada | 6 |
| Alguém insiste sem parar | O proxy responde 429 a esse endereço, e os outros quase não notam | 6 |
| Servidor reiniciado | Tudo volta sozinho, e a fila continua de onde parou | 6 |

## O que a IA devolve

Um único objeto JSON, validado por Zod em modo estrito. Campo a mais, a menos ou com valor fora da lista é saída inválida.

```json
{
  "intent": "book",
  "category": "agendamento",
  "priority": "media",
  "confidence": 0.92,
  "entities": {
    "service_name": "corte + barba",
    "professional_name": null,
    "date": "2026-12-26",
    "time": "15:00",
    "client_name": null
  },
  "missing_fields": ["professional_name"],
  "needs_human": false,
  "draft_reply": "Claro! Para sábado, 26/12 às 15h, você prefere algum profissional específico ou pode ser o primeiro disponível?"
}
```

- `intent`: `book`, `reschedule`, `cancel`, `confirm_attendance`, `ask_availability`, `ask_price`, `ask_info`, `complaint`, `billing`, `human_handoff` ou `other`.
- `category` e `priority`: os valores dos enums `conversation_category` e `conversation_priority` do banco.
- `missing_fields` e `client_name` só ficam registrados. Quem calcula o que falta é o backend.

O backend decide o que fazer com isso. Os limiares abaixo são o padrão de `ai_settings`, e cada negócio pode mudar os seus.

| Situação | O que acontece |
| --- | --- |
| Confiança a partir de 0,85 | O fluxo segue e pede só o que falta |
| De 0,60 até 0,85 | Pede esclarecimento, sem nenhuma escrita |
| Abaixo de 0,60, `needs_human`, cliente pedindo uma pessoa ou duas falhas seguidas de entendimento | Atendimento humano, com o rascunho da IA para revisar, editar e enviar |
| Assunto sensível: cobrança duplicada, reclamação grave, emergência, dado de saúde | Atendimento humano, seja qual for a confiança |
| Categoria que o negócio não automatiza (`automated_categories`) | Atendimento humano, seja qual for a confiança |

- **Resumo antes de escrever.** Marcar, remarcar e cancelar pedem o "sim" do cliente a um resumo com dados do banco, não da IA: "Corte com Rita, quinta-feira, 04/03, às 15:30, R$ 50,00. Posso marcar? Responda SIM ou NÃO."
- **Nomes.** Serviço e profissional só valem se corresponderem a um do cadastro. Se nenhum corresponder, ou se dois servirem, o robô pergunta.
- **Datas relativas.** O prompt leva a data e a hora de agora no fuso do negócio e o dia da semana dos próximos 14 dias, para resolver "amanhã" e "sexta que vem". O backend revalida o resultado e recusa passado, feriado e fora do horário.
- **O que a IA recebe.** As mensagens novas, até dez das últimas 24 horas, e os serviços com preço e profissionais. O telefone e o nome do cadastro não vão, e ela não tem nenhuma ferramenta.
- **Contexto.** A etapa e o que já foi coletado ficam em `conversations.state`, que vence em duas horas e recomeça quando o cliente muda de assunto.
- **Sem IA.** O cliente recebe um menu: 1. Agendar, 2. Remarcar, 3. Cancelar, 4. Falar com atendente.

## Contratos dos provedores

Ficam em `modules/ai`, `modules/messaging` e `modules/email`. O resto do sistema só conhece a interface.

```ts
interface AiProvider {
  readonly name: "anthropic" | "openai" | "fake";
  /** Devolve o texto cru. Validar é trabalho de quem chama, para nenhum adapter "ajeitar" a saída. */
  interpret(request: InterpretRequest, signal: AbortSignal): Promise<RawInterpretation>;
}

interface MessagingProvider {
  readonly name: "whatsapp_cloud" | "fake";
  /** Sem `externalId`, a mensagem foi aceita, mas o provedor não disse com que ID. */
  send(message: OutboundMessage, signal: AbortSignal): Promise<{ externalId: string | null }>;
}

interface EmailProvider {
  readonly name: string;
  /** O que dizer vai em dados; quem escreve o e-mail é o provedor. Ainda não há um de verdade. */
  send(email: OutboundEmail, signal: AbortSignal): Promise<void>;
}
```

- **O que parte do negócio vai em dados,** não em texto pronto: fora de uma conversa recente a Meta só aceita modelos aprovados, e quem escreve a frase é o adapter (`messaging/wording.ts`). A resposta dentro de uma conversa vai em texto.
- **O webhook fica fora do contrato.** Conferir a assinatura e ler o aviso é assunto só da Meta (`messaging/whatsapp/`). De lá saem `InboundMessage` e `DeliveryUpdate`, que já são do sistema.
- **Os `fake`** não falam com ninguém. Os de mensagem e de e-mail só registram que enviariam e, em desenvolvimento, escrevem no log o código de verificação ou o link. O de IA usa regras simples no lugar do modelo.

## Observabilidade

- Log em JSON (pino) com `correlationId` em toda linha. Ele entra pelo cabeçalho `x-correlation-id` ou é gerado, volta na resposta de páginas e rotas e segue no evento do outbox: o log do worker aponta para o pedido que originou o envio.
- Chaves sensíveis (senha, token, cookie, telefone, e-mail, nome, texto de mensagem) são censuradas pelo logger no primeiro e no segundo nível do objeto. É rede de proteção: lista e nível mais fundo passam, e a regra continua sendo não mandá-las.
- Erro de página também aparece no console do próprio Next, fora do JSON. Por isso `withTenant` e `withSystem` tiram os dados da consulta da mensagem de erro do Prisma antes de ela subir.
- `GET /health`: `ok`, `degraded` (Redis fora ou evento parado há mais de um minuto; o painel funciona) ou `down` com 503 (banco fora). Evento `dead` não aparece aqui: está no log, em `npm run outbox:dead` e no painel do negócio, que avisa no menu e lista em Configurações, Situação.
- O worker toca um arquivo a cada volta na fila (`worker/heartbeat.ts`), e o contêiner aparece como `unhealthy` se ele parar por um minuto.
- O que fazer com cada sinal está em [RUNBOOK](RUNBOOK.md).
