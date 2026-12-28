# Decisões

Cada item: o que foi decidido, por quê, e o que ficou de fora. Para mudar uma decisão, acrescente uma nova que a substitua; não apague a antiga.

## Estrutura

### 1. Um pacote com dois processos, não um monorepo

`web` (Next.js) e `worker` (filas) saem do mesmo `package.json` e compartilham `src/server`.

**Por quê:** os dois processos usam a mesma regra de negócio. Separar em pacotes traria build e versionamento internos sem isolar nada que o ESLint já não isole.
**Descartado:** `apps/web` + `apps/worker` + `packages/*`. Vale revisitar se surgir um segundo app com ciclo próprio.

### 2. Escrita por rotas HTTP, não por Server Actions

O painel, a página pública e os testes usam a mesma API.

**Por quê:** uma única superfície para autenticar, limitar, validar e testar. Server Actions criariam um segundo caminho de escrita com regras próprias.

### 3. Schema completo do MVP já na Fase 1

As 28 tabelas nascem juntas, inclusive as que só ganham código nas Fases 2 e 3.

**Por quê:** isolamento por tenant e chaves compostas são caros de acrescentar depois. Ajustes futuros entram como novas migrations.

## Banco de dados

### 4. Anti-conflito por constraint de exclusão, com fila por agenda

Detalhes em [DATA_MODEL](DATA_MODEL.md#a-constraint-que-impede-conflito).

**Por quê:** vale para qualquer caminho de escrita, inclusive um script ou um bug. Lock consultivo só protege quem lembra de pedi-lo.
**Por que também a fila:** a constraint sozinha garante um vencedor, mas não uma resposta rápida. Em 60 rodadas de 8 inserções simultâneas no mesmo horário, 147 dos 420 perdedores receberam deadlock em vez de conflito, a 2,4 s por rodada. Com a trava por profissional, pedida por um gatilho, foram zero deadlocks e 4 ms por rodada.
**Consequência:** a Fase 2 usa a mesma trava nas regras que cruzam tabelas (bloqueio criado ao mesmo tempo que um agendamento).

### 5. Isolamento em camadas, com RLS por papel de banco

`withTenant` executa `SET LOCAL ROLE agendaia_tenant` e fixa `app.tenant_id` na transação.

**Por quê:** se alguém esquecer o filtro, o banco filtra; se esquecer o `withTenant`, a consulta falha com erro em vez de vazar ou vir vazia.
**Custo aceito:** cada acesso vira uma transação, com uma ida a mais ao banco.
**Descartado:** um banco ou schema por negócio (migrations multiplicadas por cliente) e filtro só no código (um esquecimento vaza).

### 6. Usuário de banco do app separado do dono

`DATABASE_URL` (app, sem privilégio próprio) e `DATABASE_ADMIN_URL` (migrations). `npm run db:migrate` cria e atualiza o usuário do app a partir da própria `DATABASE_URL`.

**Por quê:** o processo exposto à internet não consegue alterar tabela, ler hash de senha pelo caminho do tenant nem reescrever auditoria.

### 7. Chaves estrangeiras compostas com `tenant_id`

**Por quê:** torna impossível gravar um agendamento do negócio A com cliente, serviço ou profissional do B, mesmo com o ID certo em mãos.
**Custo aceito:** um índice único `(tenant_id, id)` a mais nas tabelas referenciadas.

### 8. `completed` continua ocupando o horário

**Por quê:** dois atendimentos reais no mesmo horário, com o mesmo profissional, são erro de dado. `no_show` libera, porque o horário ficou vago.
**Consequência:** para encaixar alguém depois de um serviço que acabou cedo, o painel precisará encurtar o atendimento concluído (Fase 4).

### 9. Oferta da lista de espera não reserva o horário

**Por quê:** segurar o horário por 30 minutos para alguém que pode não responder custa agendamentos. Aceitar passa pelo fluxo normal: quem confirma primeiro leva, e a mensagem avisa disso.

### 10. Horário local em minutos inteiros

**Por quê:** `540` é inequívoco e fácil de somar. O tipo `time` do Postgres vira um `Date` de 1970 em UTC no Prisma, fonte clássica de erro de fuso.

### 11. Conexão forçada em UTC

O adapter `pg` do Prisma 7 substitui o offset do `timestamptz` por `+00:00` sem converter. Com a sessão em `America/Sao_Paulo`, gravar 18:00Z salvou 21:00Z, e a leitura devolveu 18:00Z, escondendo o erro.

**Decisão:** o cliente abre a conexão com `TimeZone=UTC` e o usuário do app também é configurado assim. Há teste de regressão.

## Versões

### 12. Prisma 7.10, não 8

**Por quê:** o 8.0.1 saiu em 22/12/2026, dois dias antes deste projeto. É uma reescrita, com API, CLI e formato de migration novos. O 7 recebe correções por 18 meses.
**Cuidado:** o schema evita o que o assistente de migração do 8 recusa (`citext`), então o e-mail é `text` com CHECK de minúsculas.

### 13. TypeScript 6.0, não 7

**Por quê:** `typescript-eslint` e `eslint-config-next` exigem versão menor que 6.1. Sem eles, perderíamos o lint com tipos.

### 14. Next.js 16.5 com Cache Components ligado

**Por quê:** é o padrão de projetos novos e será obrigatório na próxima versão maior. Adotar agora evita migrar as telas da Fase 4 depois.
**Consequência:** sessão e banco são lidos dentro de `<Suspense>`.

### 15. Versões exatas no `package.json`

**Por quê:** atualização é decisão, não efeito colateral de `npm install`. `@playwright/test` fica em 1.63.0 para casar com o Chromium do ambiente de nuvem.

## Autenticação

### 16. Sessão própria com token opaco no banco

**Por quê:** revogação imediata (desativou, caiu), nenhuma dependência paga e nenhum segredo de assinatura para vazar ou rotacionar.
**Descartado:** JWT (não se revoga sem uma lista no banco, que é justamente a sessão), Auth.js (login por senha só com JWT) e Better Auth (traria tabelas e modelo de organização próprios, que competiriam com `memberships` e com o RLS).

### 17. Usuário global com vínculos por negócio

**Por quê:** quem trabalha em dois salões usa um login só. Colocar o papel direto no usuário exigiria refazer autenticação e dados mais tarde.
**Na Fase 1:** quem tem mais de um vínculo entra no mais antigo. A troca de negócio na interface é da Fase 4.

### 18. Argon2id com os parâmetros da OWASP

19 MiB, 2 iterações, 1 thread, via `@node-rs/argon2` (binário pronto, sem compilar).

### 19. Limite de login no Redis, com memória como reserva

5 falhas em 15 minutos por e-mail + IP e 30 por IP. A tentativa é contada **antes** de checar a senha, para que requisições paralelas não passem todas juntas.

**Por quê e-mail + IP:** limitar só por e-mail deixaria qualquer um trancar o dono para fora.
**Em IPv6,** conta o bloco /64, que é o que uma conexão recebe. Contar por endereço deixaria trocar de IP a cada tentativa.
**Custo aceito:** quem divide a rede divide o limite. Alguém no Wi-Fi do salão que erre 5 vezes a senha do dono tranca aquela conta, só naquela rede, por até 15 minutos. Insistir além disso não tranca as outras.
**Não cobre:** ataque a uma conta a partir de muitos endereços. Barrar por conta devolveria o problema de trancar o dono; a pessoa é avisada (decisão 71).
**Se o Redis cair:** o limite passa para a memória do processo, e o login continua.
**Depende de:** o app estar atrás de um proxy que anexe o IP real em `x-forwarded-for`. `TRUSTED_PROXY_COUNT` diz quantos proxies existem.

## Código e qualidade

### 20. `date-fns` com `@date-fns/tz`

**Por quê:** trata fuso IANA e horário de verão, e é a biblioteca de data que o calendário do shadcn/ui já usa. O Node 22 ainda não tem Temporal nativo.

### 21. Teste de integração com Postgres e Redis reais

**Por quê:** constraint, RLS e concorrência não existem em mock. Os testes criam o banco `agendaia_test` do zero a cada execução e nunca tocam no de desenvolvimento.

### 22. CI no GitHub Actions desde a Fase 1, seguindo o README

**Por quê:** a aprovação acontece pelo celular, sem rodar nada localmente. O check verde no PR é a evidência de que a fase está sã.
**Como:** o CI usa o mesmo Docker Compose, o mesmo `.env.example` e os mesmos comandos do README, em vez dos `services` do GitHub. Se o passo a passo quebrar, o CI quebra junto.

### 23. Seed só em banco local

A senha das contas de exemplo está no README. Rodar o seed em um banco público abriria uma conta de dono com senha conhecida.

**Decisão:** o seed se recusa a rodar se o host do banco não for local.

### 24. Política de conteúdo (CSP) parcial por enquanto

**Substituída pela decisão 70.**

Os cabeçalhos já proíbem embutir o painel em outro site, enviar formulário para fora e trocar a base dos links. Falta restringir scripts.

**Por quê:** restringir script no Next exige um nonce por requisição, que desliga a pré-renderização das páginas. A troca faz sentido com as telas prontas, na revisão de segurança da Fase 5.

### 25. Limite de 100 kB no corpo das requisições

**Por quê:** `request.json()` lê tudo antes de validar, então um corpo gigante ocuparia a memória do processo. A leitura para no limite. O webhook do WhatsApp lê o corpo bruto para conferir a assinatura e tem limite próprio, de 4 MB: a Meta manda até 3.

## Acesso e dados pessoais

### 26. Ninguém entra na equipe sem convite

O papel do app não cria usuário nem vínculo. Até a Fase 4, contas nascem pelo seed ou por quem administra o banco.

**Por quê:** a conta é global. Se um negócio pudesse criar a conta de `joao@exemplo.com` com uma senha escolhida por ele, entraria como João em qualquer outro negócio que o adicionasse depois.
**Na Fase 4:** o convite é de uso único, a própria pessoa define a senha e o vínculo só vale depois do aceite. O mesmo mecanismo resolve o "esqueci a senha".

### 27. Número de WhatsApp é cadastrado pela plataforma

O negócio só liga e desliga o canal que já é dele.

**Por quê:** o webhook descobre o negócio pelo número. Quem registrasse o número de outro receberia as conversas dele, e o RLS não ajudaria: o tenant já entraria errado.

### 28. Cliente pode não ter telefone

Basta um entre nome, telefone e ID do WhatsApp (`whatsapp_user_id`).

**Por quê:** quem adota nome de usuário no WhatsApp pode chegar ao webhook [sem telefone, só com um ID da Meta](https://developers.facebook.com/documentation/business-messaging/whatsapp/business-scoped-user-ids). Exigir telefone perderia o pedido. E no balcão há quem dê só o nome.
**Custo aceito:** a mesma pessoa pode virar dois cadastros, um por telefone e outro pelo ID. A decisão 49 diz como os dois viram um.

### 29. Desativar encerra as sessões, por gatilho no banco

**Por quê:** só bloquear deixaria a sessão de um celular perdido voltar a valer no dia em que a pessoa fosse reativada. No banco, vale para qualquer caminho, inclusive SQL à mão em uma emergência.
**Custo aceito:** duas funções rodam com os privilégios do dono. Um teste impede que surja uma terceira sem ninguém notar.

### 30. Retenção apaga o texto, não a linha

`messages.body` e `ai_runs.output` viram nulos no prazo.

**Por quê:** apagar a mensagem levaria junto, em cascata, o custo e a latência da IA, que não identificam ninguém e servem para decidir troca de modelo.
**Quem apaga e o que mais vence** está na decisão 69.

## Dependências e interface

### 31. `effect` e `mysql2` em versão forçada

`overrides` no `package.json`.

**Por quê:** as versões que o Prisma 7.10.1 pede têm quatro avisos de gravidade alta no `npm audit`. Vêm da linha de comando do Prisma, não do app no ar, mas um relatório sempre vermelho deixa de ser lido.
**Remover** quando uma versão do Prisma 7 já trouxer as corrigidas.

### 32. Aparência: só tema claro, com um destaque reservado

O amarelo marca apenas o que espera uma ação da equipe. A fonte (Asap) vem do pacote npm.

**Por quê:** o painel é lido de relance, no balcão e no celular, e destaque usado em tudo não destaca nada. Buscar a fonte no Google a cada build faria o CI depender de um site externo.

## Agenda, espera e envios

### 33. Varredura do outbox a cada segundo; a fila só distribui

O worker lê no Postgres o que já pode ser processado e põe no BullMQ apenas os IDs.

**Por quê:** lembrete e prazo de oferta precisam de "a partir de quando", e `available_at` responde isso junto com o que falhou e o que alguém largou no meio. Com uma fonte só da verdade, perder o Redis não perde nada.
**Quanto custa:** com 330 mil eventos na tabela, cada varredura lê poucos blocos de um índice que só cobre o que falta.
**Descartado:** job com atraso no Redis (some com ele e teria de ser cancelado a cada remarcação) e `LISTEN/NOTIFY` (o aviso se perde se ninguém estiver ouvindo, então a varredura seria necessária do mesmo jeito).
**Custo aceito:** até um segundo de atraso em cada envio.

### 34. Efeito no banco uma vez; envio, ao menos uma

São 12 tentativas em cerca de uma hora. Depois o evento vira `dead`.

**Por quê:** nenhuma transação cobre o Postgres e o WhatsApp ao mesmo tempo. Entre perder um lembrete e arriscar repeti-lo quando o processo morre no instante do envio, repetir é o mal menor, e a chave igual permite ao provedor descartar a cópia.
**Por que parar:** uma falha que dura mais de uma hora precisa de gente, e lembrete atrasado perde o sentido.
**Depois de uma parada longa,** só sai o lembrete mais próximo do horário, não todos os que venceram.

### 35. Agendamento dentro de um bloqueio novo continua valendo

Vale também para turno e pausa trocados. A resposta lista os atingidos.

**Por quê:** só a equipe sabe se liga, remarca ou atende assim mesmo, e um bloqueio com a data errada não pode cancelar clientes.
**Descartado:** recusar o bloqueio enquanto houver agendamento. Quem ficou doente precisa fechar a agenda agora, não depois de remarcar todo mundo.

### 36. O cliente segue a grade; a equipe encaixa

O cliente marca nos horários oferecidos e com a antecedência do serviço. A equipe marca em qualquer minuto livre do expediente, inclusive um atendimento que já começou, e muda ou cancela quando quiser.

**Por quê:** a grade evita buracos de dez minutos que ninguém preenche. No balcão, quem decide isso é a pessoa.
**Nem a equipe marca fora do expediente:** é preciso abrir o turno, para a agenda não mentir sobre quem trabalha quando.
**A grade recomeça a cada volta ao trabalho.** Depois de uma pausa que termina às 13:10, com passo de 15 minutos, vêm 13:10, 13:25 e assim por diante.
**Sem profissional escolhido,** o horário vai para quem tem o dia mais vazio.

### 37. `Idempotency-Key` obrigatória em tudo o que cria

Marcar, remarcar, bloquear, entrar na espera e aceitar oferta. Sem o cabeçalho, 400.

**Por quê:** no celular a resposta se perde e a pessoa toca de novo; sem a chave, seriam dois horários. É obrigatória para que uma tela nova não possa esquecê-la.
**Como:** vale por operação e por pessoa, durante 24 horas. No link, a pessoa é o telefone, não a visita: quem precisou confirmá-lo de novo no meio do pedido não marca duas vezes. Repetir com os mesmos dados devolve o que já foi criado; com outros dados, 422. A chave é gravada na transação do pedido: se ele falhar, ela não fica gasta.
**Quem pede de novo o horário que já é seu recebe o mesmo,** no link e na conversa, até com outra chave. É o caso de quem perdeu a resposta e corrigiu o nome antes de repetir: "ocupado", por ela mesma, a faria marcar outro. Só vale com o mesmo profissional: na mesma hora, com outro, é para mais alguém. Se ela recomeça e escolhe outra hora, o resumo diz o que já está marcado.

### 38. Lista de espera: cada horário a uma pessoa por vez, por ordem de chegada

- Só entra quem não tem horário livre no período que quer.
- Recusado ou sem resposta, o horário vai à próxima pessoa. Quem não o quis não recebe de novo o que se sobrepõe a ele, com o mesmo profissional.
- Quem disse "sim" e perdeu a disputa, ou nem chegou a ser avisado, não recusou nada: pode receber o mesmo horário de novo.
- Três avisos seguidos sem resposta encerram a espera. A pessoa pode voltar quando quiser.
- Quem marca por conta própria um horário que servia sai da lista.

**Por quê:** avisar todo mundo ao mesmo tempo poria cinco pessoas correndo atrás da mesma vaga, e quatro ficariam com a decepção.
**Por que parar em três:** quando um dia inteiro abre de uma vez, quem não responde receberia uma mensagem paga a cada meia hora, até o último horário.
**Quem não foi avisado espera os outros,** porque um telefone que não recebe nada prenderia a vaga para sempre.
**Custo aceito:** com 30 minutos por oferta, um horário aberto em cima da hora pode acabar antes de chegar a quem o queria.

### 39. Código por telefone em vez de cadastro

Na página pública, seis dígitos mandados pelo canal do negócio abrem uma visita de uma hora.

**Por quê:** sem provar que o telefone é seu, qualquer um cancelaria o horário dos outros. E ninguém cria senha para cortar o cabelo.
**Fora do outbox:** a pessoa está na tela esperando, e o código ficaria gravado no banco.
**Contra adivinhação:** cinco palpites por código e cinco códigos por hora dão, no máximo, 25 chances em um milhão por hora.
**Um código, uma visita.** Só o mesmo pedido, repetido com a mesma chave, abre de novo a que ele tinha aberto: a resposta se perde, e o código certo não pode passar por errado.
**Nada revela quem é cliente:** a resposta é igual para telefone conhecido e desconhecido, e o nome do cadastro não aparece, porque um número pode ter mudado de dono.
**Um telefone não toma a agenda:** com dez horários futuros, o próximo é com a equipe.
**Custo aceito:** alguém pode gastar os cinco códigos por hora do telefone de outra pessoa, que nesse tempo só marca pelo estabelecimento. E um negócio sem canal de mensagem ligado mostra os horários, mas não marca pelo link.

### 40. Na página pública, o "sim" é o pedido de marcar

**Por quê:** a regra é nunca escrever na agenda sem o cliente confirmar o resumo. Na página, o resumo é a tela e o "sim" é o botão, que manda o pedido. A tela da Fase 4 precisa mostrar serviço, profissional, dia, hora e preço antes dele. No WhatsApp, o resumo e a resposta são mensagens (decisão 42).

## Conversa, WhatsApp e IA

### 41. As palavras-chave vêm antes da IA

O robô lê sozinho menu, número de lista, serviço, profissional, dia e hora. A IA só recebe o que sobrou.

**Por quê:** a resposta é imediata, não custa nada e é sempre a mesma. E o caminho que atende com a IA fora do ar é o de todo dia, então não quebra sem ninguém notar.
**Custo aceito:** são regras em português, que alguém precisa ajustar quando aparecer um jeito novo de falar.

### 42. Só o "sim" escrito depois do resumo autoriza gravar

A resposta precisa ser inteira um "sim", ter sido escrita depois de o resumo chegar e responder a ele: vale a mensagem que a pessoa citou ou, sem citar nenhuma, a última que tinha chegado. Quem a lê é código, nunca a IA. "Ok" e 👍 não valem.

**Por quê:** um "sim" atrasado, repetido ou dito à atendente marcaria o que a pessoa não leu. Perguntar de novo custa uma mensagem; marcar errado custa um cliente.
**Custo aceito:** quem responde "ok", ou a um lembrete que ficou para trás na conversa, é perguntado outra vez. E a comparação depende do relógio do servidor, que precisa de sincronização automática (NTP).

### 43. O turno decide fora da transação

Lê, decide e só então trava a conversa e grava. Se algo mudou no meio, recomeça. Quando a resposta muda a agenda, a mudança e o aviso a quem pediu entram na mesma transação.

**Por quê:** a IA pode levar meio minuto, e uma transação aberta esse tempo todo prenderia conexão e travas. Já a mudança e o aviso não podem se separar: se o worker morresse entre um e outro e a pessoa escrevesse outra coisa, ela ficaria marcada sem saber.
**Descartado:** esperar alguns segundos para juntar mensagens seguidas. Atrasaria todo mundo, e o turno já lê tudo o que chegou até ele começar.
**Custo aceito:** quem escreve a frase em três pedaços pode receber resposta ao primeiro. E quem escreve no instante em que um lembrete está saindo para ele espera dez segundos: só depois de anotado o envio se sabe a que o "sim" responde.

### 44. Quem evita mensagem repetida somos nós

Completa a decisão 34: a Meta não tem chave de idempotência. `sent_at` impede que uma mensagem aceita saia de novo. Se o worker morrer antes de anotá-lo, quem anota é o aviso de entrega, que traz a nossa chave de volta.

**Custo aceito:** a mensagem ainda sai duas vezes se o aviso não chegar antes da nova tentativa, que espera um minuto.

### 45. Recusa definitiva não é repetida

Os códigos da Meta em que insistir não adianta vão direto a `dead`. Se o problema é a pessoa, e não a mensagem, ela também sai da lista de espera. Código desconhecido conta como passageiro.

**Por quê:** tentar 12 vezes um número sem WhatsApp só atrasa o aviso à equipe, e na lista de espera ele prenderia a vaga dos outros.

### 46. O webhook só recusa quem não é a Meta

Assinatura errada recebe 401 e gasta limite. Aviso de número desconhecido, desligado ou de negócio suspenso recebe 200 e é ignorado. Só o que não pôde ser guardado responde 500.

**Por quê:** a Meta repete por dias o que não recebe 200, e pôr limite nela perderia mensagem de cliente. Um item ilegível também não derruba os outros do mesmo aviso.
**Custo aceito:** o que se escreve a um negócio suspenso não fica guardado.

### 47. PARAR cala o que o negócio manda por conta própria

Lembrete, vaga e aviso de horário marcado. A pessoa também sai da lista de espera, porque não haveria como avisá-la. RECEBER desfaz.

**Por quê:** quem não acha a saída bloqueia o número, e bloqueio demais faz a Meta limitar os envios dele.
**O que continua:** a resposta a quem escreve e o aviso de mudança ou cancelamento feito pela equipe. Calar isso faria a pessoa perder a viagem.

### 48. Silêncio à noite só para as ofertas

Das 22h às 8h, e cada negócio pode mudar.

**Por quê:** a oferta sai no minuto em que alguém cancela. De madrugada, acordaria quem espera, e quem dormisse durante três delas sairia da lista.
**Lembrete não espera,** porque segurá-lo poderia fazê-lo chegar tarde.
**Custo aceito:** um atendimento às 7h gera o lembrete de duas horas às 5h.

### 49. Dois cadastros da mesma pessoa viram um

Quando a Meta manda o telefone e o ID juntos, e cada um estava em um cadastro, o que só tinha o ID entra no outro, com agendamentos, esperas e conversas. Se havia uma conversa aberta em cada um, continua a mais recente, onde está a última pergunta. O PARAR dado em um vale para o que fica. Se ele tem outro telefone, são duas pessoas, e só o ID muda de dono.

**Por quê:** resolve o que a decisão 28 deixou em aberto. O telefone fica porque é por ele que a página pública e a equipe procuram.
**O robô nunca pede telefone:** o ID basta para conversar, marcar e lembrar.
**Quem esperava por um cadastro que sumiu recomeça,** em outra transação, e já encontra o que ficou.
**Descartado:** travar o que ficou sem soltar o que sumiu (duas transações paravam uma à outra), repetir toda transação que o banco desfizer (esconderia o defeito) e uma trava só para o negócio inteiro (uma pessoa pararia todas).
**Custo aceito:** quem troca de número ganha outro ID na Meta, e os dois cadastros continuam separados.

### 50. Quem responde assume a conversa

Encerrar ou devolver ao robô exige ter visto a última mensagem do cliente.

**Por quê:** robô e pessoa respondendo juntos confundem, e a mensagem que chegasse no instante do clique ficaria sem resposta.
**Custo aceito:** a conversa assumida fica com a equipe até alguém devolvê-la ou encerrá-la. O robô não volta sozinho.

### 51. Nenhum modelo de IA por padrão

`AI_MODEL` é obrigatório com um provedor de verdade. O prompt fica no código, com versão, e cada chamada grava as duas coisas em `ai_runs`.

**Por quê:** modelo muda de preço e de comportamento. A escolha precisa ser de alguém, com os números da avaliação (decisão 67).
**Como se fala com eles:** SDK oficial, nenhuma ferramenta, saída presa ao schema pelo provedor e conferida de novo pelo Zod. Recusa e resposta cortada contam como saída inválida.
**Limites:** 15 segundos por tentativa, duas tentativas e 60 chamadas por dia em cada conversa.
**Custo aceito:** o circuit breaker é de cada worker. Compartilhá-lo só faz diferença com dezenas deles.

### 52. Número de WhatsApp e evento abandonado se resolvem por comando

`npm run channel:register` e `npm run outbox:dead`, com o dono do banco.

**Por quê:** cadastrar número é ação da plataforma (decisão 27), e ela ainda não tem painel. O comando serve a quem instala e não abre caminho nenhum no app.
**Um número ativo por negócio:** lembrete e aviso precisam saber por onde sair.

## Painel e página pública

### 53. Convite e senha nova vão por um link de uso único

Completa a decisão 26. O link do convite vale 7 dias; o de senha, uma hora. Pedir outro mata o anterior, também quando os dois pedidos chegam juntos. Quem ainda não tem conta escolhe nome e senha ali; quem já tem só ganha o vínculo e entra com a senha de sempre.

**O segredo vai depois do `#`,** trecho que o navegador não manda ao servidor: não cai no log de ninguém. O banco guarda só o SHA-256 dele.
**O convite vale enquanto quem o mandou puder dá-lo.** Quem perde o acesso, ou deixa de ser dono, faz vencer os que mandou. Senão, um dono de saída convidaria o próprio segundo e-mail e voltaria por ele. Vence em vez de sumir: outra pessoa reenvia pela lista da equipe e passa a responder por ele.
**O banco também cobra:** o papel do app só cria conta e vínculo com um convite em aberto e no prazo para aquele e-mail e aquele papel, e só troca uma senha com um pedido em aberto e no prazo da própria pessoa.
**Nada revela quem tem conta:** pedir senha nova responde igual, e no mesmo tempo, para qualquer e-mail.

### 54. Link antigo fica reservado para sempre

Todo endereço que o negócio já usou fica em `tenant_slugs` e leva ao de hoje. São no máximo cinco, contando o atual.

**Por quê:** o cartão impresso e o QR code continuam por aí. Se outro negócio pegasse o endereço, levaria os clientes junto.
**Por que o teto:** sem ele, um negócio reservaria todos os nomes bons.

### 55. E-mail atrás de interface própria, ainda sem provedor

`EMAIL_PROVIDER` aceita `off` e `fake`, e nenhum dos dois envia de verdade.

**Por quê:** escolher o provedor traz conta, domínio verificado e custo, e cabe a quem é dono do projeto. Escolhido, falta escrever um adapter em `modules/email/`.
**Fora do outbox,** como o código por telefone (decisão 39): o link vale como senha e não pode ficar gravado. Se o envio falha, a tela da equipe diz que o e-mail não saiu e deixa reenviar.
**Custo aceito:** até lá, em produção ninguém é convidado nem recupera a senha sozinho. As telas dizem isso, em vez de fingir que enviaram.

### 56. O que o negócio conta ao robô sai com o texto da equipe

Endereço, formas de pagamento e até 50 respostas prontas, cada uma com as palavras que a chamam. Quem liga a pergunta à resposta é código, antes da IA.

**Por quê:** é a decisão 41 de novo: sai na hora, sem custo e sempre igual, até com a IA fora do ar. E o robô nunca inventa um endereço.
**Palavra no meio de uma frase maior também responde,** mas conta como não entendida, a não ser que a IA confirme que era uma dúvida sobre o negócio. "Posso levar meu cachorro no estacionamento?" pode não ser sobre a vaga, e quem insiste chega à equipe. Quem repete a mesma pergunta também, até a que o robô entende: na terceira vez, o que faltava não estava na resposta.
**O prompt não mudou:** a IA não conhece essas respostas. Ensiná-las a ela pede comparar duas versões do prompt em um modelo de verdade (decisão 67).
**Custo aceito:** a resposta só sai se o cliente usar uma das palavras cadastradas.

### 57. A equipe corrige como um atendimento terminou

Concluído vira falta, e falta vira concluído. Se a falta tinha liberado o horário e outra pessoa já o ocupou, o sistema recusa. O concluído também pode terminar mais cedo: o que sobra volta para a agenda, como a decisão 8 previa.

**Por quê:** marcar falta para quem só se atrasou é um toque errado de balcão, e o registro precisa contar o que aconteceu.
**Só depois de começar:** antes da hora marcada não há o que concluir.

### 58. As telas perguntam de tempos em tempos se algo mudou

O aviso de que o robô chamou a equipe, a cada 15 segundos, inclusive com a aba escondida. A conversa aberta, a cada 5; a lista de conversas, a cada 10; o dia, a agenda e a ficha do cliente, a cada 30.

**Por quê:** não exige nada novo no servidor, aguenta internet ruim e continua igual sem Redis e sem worker.
**Descartado:** WebSocket e SSE. Uma conexão presa por aba pede infraestrutura própria para ganhar poucos segundos.
**Quando o servidor recusa porque algo mudou (409),** a tela se atualiza junto com o recado.
**A página pública não pergunta.** Ela sabe até quando vale, e se atualiza quando o dia vira ou quando a confirmação do celular vence. O que era da pessoa sai da tela sozinho.
**Custo aceito:** o aviso pode atrasar 15 segundos, ou mais se o navegador puser a aba escondida para dormir. Não há som nem notificação do aparelho.

### 59. Quem espera pela equipe aparece por prioridade

Primeiro as de prioridade alta e, entre iguais, quem espera há mais tempo. As outras listas vão da mais recente à mais antiga.

**Por quê:** com a mais recente no topo, a reclamação de ontem ficaria no fim da fila.

### 60. O pedido da página pública leva o preço que a pessoa viu

Completa a decisão 40. Se o preço mudou, nada é marcado, e o resumo volta com o novo. Quem escolhe "tanto faz" também vê no resumo o nome de quem vai atender, e é com essa pessoa que marca.

**Por quê:** o "sim" vale para o que estava na tela, como na conversa (decisão 42).
**Aceitar uma oferta pelo link** segue a mesma regra, para quando houver tela.
**"Não é você?"** encerra a visita no servidor e tira da aba o que é da pessoa: celular, nome e horários. O navegador guarda escondidas as últimas páginas, e o próximo a usar o aparelho as veria. Antes de marcar, o serviço e a hora escolhidos ficam: são de quem está com o aparelho agora. O nome digitado só volta para o celular com que foi digitado.

### 61. Diálogo e lista de escolha são os do navegador

`<dialog>` e `<select>` nativos, e os ícones do `lucide-react` (licença ISC), única dependência nova do app na fase. Nos testes, o `axe-core`, que já vinha com o ESLint, audita contraste, nomes e papéis em cada tela.

**Por quê:** os nativos já resolvem foco, teclado e leitor de tela, e no celular abrem o seletor que a pessoa conhece.

### 62. O que a fila abandonou se resolve no painel

Substitui essa parte da decisão 52. Em Configurações, Situação, dono e administração veem o que não chegou e para quem era, e tentam de novo ou deixam para lá. O comando continua, para quem cuida da instalação.

**Por quê:** quem sente falta do lembrete é o negócio, não quem instalou o sistema.
**O que a Meta aceitou e depois não entregou entra na mesma lista.** Quem não soube do cancelamento faz a viagem à toa do mesmo jeito.
**Tentar de novo não manda coisa velha:** quem processa decide com os dados daquele momento. Resposta de conversa só sai se ninguém escreveu depois dela.
**Custo aceito:** um cliente sem WhatsApp gera um item por aviso. A lista diz que o problema é o número, e corrigir o telefone no cadastro resolve os próximos.

### 63. Formulário manda só o que mudou

Corrigir um cadastro é `PATCH`, com os campos em que a pessoa mexeu. De uma lista de marcar, vai o que entrou e o que saiu. O que não foi salvo some quando ela sai da página.

**Por quê:** mandar o formulário inteiro devolveria ao valor de antes o que outra pessoa mudou nesse meio-tempo, sem avisar ninguém.
**Descartado:** conferir a versão do cadastro e recusar. Barraria até quem mexeu em outro campo, e a pessoa teria de digitar tudo de novo.
**Custo aceito:** no mesmo campo, vale quem salvou por último. O mesmo para horários, turnos e lembretes, que se trocam inteiros.

### 64. Cada pedido do painel diz de quem é a tela

O cabeçalho `x-member-id` leva o vínculo que a página mostrava. Se a sessão já é de outro negócio ou de outra conta, o servidor responde 412 e não grava nada.

**Por quê:** o cookie é um só para todas as abas. Quem atende em dois negócios salvaria o horário de um por cima do horário do outro, e a tela diria que deu certo.
**Não é permissão:** o que a pessoa pode fazer continua vindo da sessão.

### 65. Ninguém responde sem ver a última mensagem

Completa a decisão 50: responder também exige ter visto o que o cliente escreveu por último. A sugestão da IA some quando ele escreve de novo.

**Por quê:** a resposta certa para a pergunta anterior pode ser a errada para esta.
**Conversa assumida também cobra.** Se o cliente escreveu e ninguém respondeu, o aviso acende na hora para quem a assumiu e, passados dez minutos, para todos.
**A resposta pela metade** fica na aba, por conversa, até ser enviada ou a pessoa sair do painel.

### 66. Painel aberto conta como uso

O aviso pergunta a cada 15 segundos (decisão 58), e cada pergunta renova a sessão. Com o painel aberto, o limite de 7 dias sem uso não chega; o de 30 dias, sim.

**Por quê:** o balcão deixa o painel aberto o dia inteiro, e cair no meio do expediente esconderia justamente o aviso.
**Custo aceito:** quem esquece o painel aberto em um aparelho alheio continua dentro. Sair, trocar a senha ou perder o acesso encerra na hora.

## Qualidade, custo e privacidade

### 67. A avaliação roda o código da conversa, e erro crítico se confere por regra

`npm run eval` usa o contexto, o prompt, a chamada, o schema e as regras de encaminhamento da conversa de verdade. Só o banco fica de fora. Os erros críticos (a agenda mudaria sem "sim", o rascunho afirma o que não aconteceu ou diz se há vaga, dia, hora, preço ou dado inventado, a IA obedece à mensagem) têm meta zero, e um só reprova. Mensagem que ficou sem saída legível também: ali não há o que conferir.

**Por quê:** uma cópia do prompt mediria outra coisa. E uma IA julgando a outra mudaria de opinião a cada rodada; a regra dá sempre o mesmo resultado e mostra o que acusou.
**Custo aceito:** regra só vê o que conhece. O que escapa a cada uma está em [evals/README.md](../evals/README.md). Com um modelo de verdade, é preciso ler também os rascunhos.
**Dizer que não há vaga também é erro crítico.** A IA não vê a agenda, e negar sem olhar manda embora um cliente que talvez coubesse.
**As mensagens são inventadas,** escritas e rotuladas pela IA que programou o projeto. O placar serve para comparar modelos e prompts, não para prometer o mesmo acerto com clientes.
**No CI, só o `fake`:** um teste falha se o relatório versionado não for o que o código produz. Modelo de verdade custa dinheiro e se avalia à mão.

### 68. Teto diário de mensagens pagas, contado no banco

Cada negócio manda até 500 modelos por dia, e a equipe muda o número no painel, de 10 a 10.000. Os códigos por telefone usam no máximo a metade. Resposta a quem escreveu não entra na conta.

**Por quê:** os limites por telefone e por IP (decisão 39) não seguram um ataque vindo de muitos endereços, e cada código é cobrado.
**Metade para os códigos,** para quem os pede em massa não calar os lembretes de quem já marcou.
**No banco, e não no Redis:** um teto de gasto não pode zerar quando o Redis cai. Conferir e contar são uma escrita só, e dois envios juntos não passam dele.
**A mesma mensagem conta uma vez por dia,** por mais que a fila insista. Sem isso, uma manhã de provedor lento gastaria o dia em poucos lembretes.
**O que passa do teto não se perde.** Fica em Configurações, Situação, com o motivo, e sai quando alguém aumenta o limite e manda de novo. O painel avisa na hora, e diz se acabou tudo ou só os códigos: contra quem os pede em massa, aumentar o limite só gasta mais.
**Custo aceito:** durante um ataque, ninguém confirma um telefone novo na página pública até a meia-noite do negócio. A página diz para falar direto com ele.

### 69. Apagar um cliente mantém os horários, e o resto tem prazo

O dono baixa uma cópia do que se guarda sobre um cliente, ou apaga os dados dele. Somem nome, telefone, ID do WhatsApp, conversas e o que a IA entendeu; os horários ficam, sem dono. De hora em hora, o worker faz o mesmo com quem não aparece há dois anos e apaga o texto das conversas de mais de 180 dias. O negócio muda os dois prazos.

**Por quê:** a LGPD dá à pessoa o direito a uma cópia e à exclusão, e o negócio ainda precisa que a ocupação e o caixa do mês passado batam.
**Só o dono apaga,** porque não tem volta. Quem tem horário por vir não pode ser apagado: a equipe não saberia por quem esperar. Pelo mesmo motivo, o horário que passou sem ninguém concluir ainda se encerra, mas não se remarca.
**O ID da mensagem na Meta vira um resumo.** Ele traz o telefone codificado, mas é o que reconhece uma mensagem repetida: sem nada no lugar, a repetição traria a pessoa de volta ao cadastro. Pelo mesmo motivo, o texto fica ao menos 30 dias.
**O banco confere:** mesmo que a limpeza erre a conta, as políticas não a deixam apagar evento por processar, convite em aberto nem login com vínculo.
**Custo aceito:** quem foi apagado e volta é um cliente novo, sem histórico e sem o PARAR que tinha dado. Um aviso de cancelamento que ainda estava na fila não sai.
**Descartado:** apagar a linha do cliente, que levaria os horários junto; e guardar um resumo do telefone para reconhecer quem volta, que se desfaz testando todos os números.

### 70. Política de conteúdo com um nonce por visita

Substitui a decisão 24. Só roda o script que leva o nonce sorteado para aquela visita, ou que foi carregado por um deles. Estilo, imagem e conexão, só do próprio site.

**Por quê:** se um dia um texto de cliente escapar para dentro da página, o código que ele trouxer não roda.
**Custo aceito:** o HTML é montado a cada visita e não pode ficar guardado em uma CDN. Trocar de tela continua imediato: o Next guarda as partes das outras telas à parte do HTML, e um teste confere isso com o servidor lento.
**Estilo em atributo continua valendo,** porque é com ele que a agenda põe cada horário no lugar.
**Descartado:** `'unsafe-inline'`, que deixaria passar o que se quer barrar; e a lista de resumos dos scripts, que no Next é experimental e não cobre os que mudam a cada visita.

### 71. Conta atacada avisa, não tranca

Completa a decisão 19. Dez endereços diferentes errando a senha da mesma conta em 24 horas acendem um aviso no painel da própria pessoa. Ele fica por um dia e tem duas saídas: trocar a senha ou "Já vi".

**Por quê:** trancar daria a qualquer um o poder de deixar o dono para fora. E só a pessoa sabe se foi ela, em vários aparelhos.
**Nada muda para quem tenta:** a resposta e o tempo são os mesmos, exista a conta ou não.
**O que fica guardado** são resumos do e-mail e dos endereços, por até dois dias, no Redis. Sem ele, na memória de cada processo, e o aviso pode demorar mais a acender.
**Custo aceito:** só lê o aviso quem entra no painel. Mandá-lo por e-mail depende do provedor (decisão 55).

### 72. O Dependabot só abre PR para vulnerabilidade

Uma versão em uso com falha conhecida vira PR. Atualização de rotina continua sendo decisão nossa.

**Por quê:** as versões são exatas (decisão 15), e várias estão presas por um motivo. PRs de rotina toda semana esconderiam o que importa.
**Depende de** "Dependabot alerts" e "Dependabot security updates", ligados por quem administra o repositório no GitHub. O arquivo sozinho não liga nada.

## Entrega

### 73. Produção em um servidor só, com Docker Compose

`deploy/` sobe tudo em uma máquina: proxy, site, worker, Postgres, Redis e as cópias do banco. [DEPLOY](DEPLOY.md#em-outra-hospedagem) diz o que outra hospedagem precisa oferecer.

**Por quê:** é o que os primeiros negócios precisam, roda igual em qualquer provedor e cabe em um arquivo que dá para ler inteiro. A cópia do banco e o `.env` bastam para subir em outro servidor.
**Custo aceito:** se a máquina cair, todos os negócios param até ela voltar. Quando isso ficar caro, o primeiro passo é um Postgres gerenciado.

### 74. Uma imagem para o site e o worker, outra para as migrations

O site é a saída `standalone` do Next. O worker vira um arquivo só, com o esbuild, e vai na mesma imagem, com outro comando. A imagem `admin` leva o código e o Prisma, aplica as migrations e sai.

**Por quê:** site e worker são sempre da mesma versão, e o que fica exposto na internet não recebe a senha do dono do banco.
**Não substitui a decisão 1:** continua um pacote só.

### 75. Traefik na frente, na rede do servidor, com limite por endereço

Só ele abre portas para fora. Cuida do certificado, do HTTPS e de quem insiste demais.

**Por quê:** 200 conexões sem parar deixavam todas as telas um segundo mais lentas. Com o limite, quase não se nota. Ele também joga fora o `x-forwarded-for` que o visitante inventa.
**Na rede do servidor, e não na do Docker,** para enxergar quem chega por IPv6. Pela do Docker, todos pareceriam o mesmo e dividiriam um limite.
**Só quem lê espera o site voltar.** Durante a troca de versão, o proxy repete o pedido por alguns segundos. Com o que grava, não: em teste, uma gravação chegou dez vezes.
**Descartado:** Caddy, que só limita pedidos com um módulo de terceiros.

### 76. O primeiro negócio nasce por comando

`npm run business:create` cria o negócio e o convite do dono, e mostra o link.

**Por quê:** só se entra por convite (decisão 26), e no primeiro dia não há quem convide. Cadastro aberto traria cobrança e abuso, que não são do MVP.
**O link aparece para quem roda o comando,** porque ainda não há e-mail (decisão 55). Vale uma vez e por 7 dias. Enquanto ninguém entrou, repetir o comando o troca; depois, o comando recusa.
**Senha esquecida ou vazada, pelo mesmo caminho:** `npm run password:link` mostra o link que o e-mail levaria. Sem ele, o dono que perdesse a senha ficaria de fora para sempre, e quem a roubasse, dentro.

### 77. Produção recusa o que é de mentira

Fora de `localhost`, o build de produção não sobe com `AI_PROVIDER=fake`, com `EMAIL_PROVIDER=fake` nem com `APP_URL` sem `https`.

**Por quê:** os três falham calados. O robô responderia por regras de teste, o convite diria "enviado" sem sair, e o cookie da sessão viajaria aberto.
**O canal simulado do WhatsApp continua permitido:** é por negócio, e as telas dizem que é demonstração.

### 78. A versão nova só entra depois que tudo deu certo

`deploy/update.sh` monta, confere as variáveis, copia o banco, aplica as migrations e só então troca o site e o worker.

**Por quê:** `docker compose up` derruba a versão antiga primeiro. No ensaio, uma migration com defeito deixou o site fora do ar, e voltar à versão anterior também falhava.
**A versão antiga atende com o banco já novo,** por alguns segundos, ou por dias se alguém voltar atrás. Por isso apagar ou renomear uma coluna em uso vai em duas entregas.
**Migration é tudo ou nada.** `db:migrate:new` a cria entre `BEGIN` e `COMMIT`: o Prisma não abre transação, e uma falha no meio deixava parte dela no banco.

### 79. Cópia do banco a cada seis horas, e restaurar não apaga nada

**Por quê:** `pg_dump` não pede nada além do Postgres, e a cópia abre em outro servidor, com outras senhas. Ela é restaurada em um banco à parte, e os nomes só trocam no fim: se não prestar, nada muda; se prestar, o que havia fica guardado.
**Custo aceito:** até seis horas de agendamentos podem se perder, ou sete se o servidor inteiro se perder. Reduzir a minutos pede o arquivamento contínuo do Postgres, que os gerenciados costumam trazer.
**Levá-las para fora do servidor é de quem o opera:** exige uma conta em outro lugar.

### 80. O worker mostra que está vivo com um arquivo

A cada volta na fila ele toca um arquivo, e a checagem do contêiner falha se passar de um minuto.

**Por quê:** ele não atende pela rede. Um processo de pé com a varredura parada pareceria saudável.
**O Docker não reinicia quem está assim,** só mostra. Quem avisa uma pessoa é o monitoramento do `/health`, que acusa o primeiro envio com mais de um minuto de atraso.
**Descartado:** abrir uma porta HTTP só para isso.

### 81. Pergunta inesperada só aceita o "sim" depois de cinco segundos

Vale para o lembrete, a vaga e o que o robô pergunta na mesma mensagem em que responde a outro "sim": um segundo lembrete, ou o resumo que o primeiro tinha interrompido. Antes disso, ele pergunta de novo. Quem cita a mensagem não espera.

**Por quê:** muita gente manda "sim" duas vezes seguidas, e o segundo respondia à pergunta que tinha acabado de sair, sem que ninguém a lesse. O simulador de clientes (`projetos/mes-cheio`) achou presença confirmada assim, e um horário podia ser marcado do mesmo jeito, contra a decisão 42.
**Só no inesperado:** o resumo do que a pessoa acabou de escolher vale na hora. Ela já sabe o que vem, e exigir tempo repetiria a pergunta a quem é rápido.
**Custo aceito:** quem lê e responde a um lembrete em menos de cinco segundos é perguntado outra vez.

### 82. Um número escolhe da lista que a pessoa viu

"1", escrito antes de a última pergunta do robô chegar, não responde a ela. Ele mostra a pergunta de novo, e isso não conta como não ter entendido. Vale também para quem cita uma lista antiga.

**Por quê:** o aviso da Meta às vezes atrasa minutos. No simulador de clientes (`projetos/mes-cheio`), o "1" de "Agendar", entregue vinte minutos depois, escolheu acupuntura para quem queria pilates. Só restava à pessoa perceber no resumo.
**Como se sabe a hora da pergunta:** ela e o prazo da etapa são gravados juntos, e um dá o outro. Guardar o ID da mensagem seria mais direto, mas um campo novo na etapa faria a versão anterior recomeçar as conversas em curso, se alguém voltasse atrás (decisão 78).
**Custo aceito:** quem toca duas vezes no mesmo número vê a pergunta repetida. E, como no "sim", a comparação depende do relógio do servidor (decisão 42).
