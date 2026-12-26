# Antes do primeiro cliente

O que falta para um negócio de verdade usar o AgendaIA. Nada aqui foi contratado nem cadastrado: contas, chaves, domínio e contratos são seus.

Marque cada item só depois de ver funcionando.

## 1. O que só você consegue providenciar

Comece pela Meta e pelo e-mail, que têm prazo de outras pessoas.

| O quê | Sem isto | Repare |
| --- | --- | --- |
| **Um servidor** | Nada vai ao ar | O tamanho está em [DEPLOY](DEPLOY.md#do-que-o-servidor-precisa). Perto dos clientes, as telas abrem mais rápido |
| **Um domínio** | Não há HTTPS, nem webhook da Meta | Serve um subdomínio, como `agenda.suaempresa.com.br` |
| **A conta na Meta:** app, conta do WhatsApp, o número de cada negócio, sete modelos aprovados e uma forma de pagamento | Só o painel funciona. A página pública também para, porque o código que confirma o celular vai pelo WhatsApp | O número não pode continuar em uso no aplicativo. A lista inteira está em [WHATSAPP](WHATSAPP.md#o-que-só-você-consegue-providenciar) |
| **Um provedor de e-mail** | Só o dono entra no painel: ninguém é convidado, e quem esquece a senha depende de você | Escolhido o provedor, ainda falta escrever a ligação com ele ([decisão 55](DECISIONS.md)). O código não envia e-mail de verdade |
| **Uma chave de IA,** da Anthropic ou da OpenAI | O robô atende pelo menu, e tudo funciona | Pode ficar para depois. Defina um limite de gasto por mês no provedor |
| **Política de privacidade e termos de uso,** em duas páginas públicas | A Meta não publica o app sem o endereço dos termos | O AgendaIA não traz esses textos. Podem ficar em qualquer site |
| **Contratos:** com cada negócio, e os de tratamento de dados da hospedagem, da Meta, da IA e do e-mail | Ninguém sabe quem responde pelos dados dos clientes | A LGPD separa quem decide sobre os dados, que é o negócio, de quem os trata por ele, que é você. Peça a um advogado |

## 2. Servidor

- [ ] A instalação de [DEPLOY](DEPLOY.md#instalar) terminou, e `sh check.sh SEU-DOMÍNIO`, rodado no próprio servidor, diz `ok` em todas as linhas.
- [ ] **Em até 15 minutos depois dele,** abra `https://SEU-DOMÍNIO/convite#teste` em um celular, no 4G. O certo é "Este convite não vale mais". Se aparecer "Muitas tentativas", `TRUSTED_PROXY_COUNT` está baixo demais: todos dividem um limite só, e um visitante trancaria o login dos outros. O contrário, alto demais, o `check.sh` já acusa.
- [ ] `timedatectl` diz `System clock synchronized: yes`.
- [ ] Um serviço de monitoramento procura `"status":"ok"` em `/health` e avisa no seu celular. Prova: `docker compose stop redis`, espere o aviso e rode `docker compose start redis`. Nada se perde nem sai do ar enquanto isso.
- [ ] As cópias do banco saem do servidor sozinhas, de hora em hora ([como](DEPLOY.md#cópias-do-banco)).
- [ ] Uma cópia foi [restaurada](RUNBOOK.md#restaurar-uma-cópia-do-banco) em outra máquina, e deu para entrar no painel de lá.
- [ ] O servidor foi reiniciado uma vez, e o site voltou sozinho.
- [ ] O SSH só aceita chave, e o `deploy/.env` está guardado em um gerenciador de senhas.

**Em outra hospedagem,** confira também a lista de [DEPLOY](DEPLOY.md#em-outra-hospedagem), que inclui o limite de pedidos por endereço e o `noeviction` do Redis.

## 3. WhatsApp

- [ ] Os passos 1 a 4 de [WHATSAPP](WHATSAPP.md#1-variáveis-de-ambiente) foram feitos, primeiro com um número de teste.
- [ ] O app está publicado. Em modo de desenvolvimento, alguns avisos não chegam.
- [ ] O token é de um usuário do sistema. O temporário vence em pouco tempo.
- [ ] A conta tem forma de pagamento, e os sete modelos estão aprovados.
- [ ] As [seis conferências](WHATSAPP.md#6-conferir) deram certo no seu telefone.
- [ ] Um lembrete chegou na hora certa, e a resposta SIM apareceu no painel.

## 4. IA

Pode abrir sem ela e ligar depois.

- [ ] `npm run eval` com o modelo escolhido terminou com zero erros críticos, e você leu os rascunhos ([como fazer](../evals/README.md)).
- [ ] Alguém que atende no balcão leu as mensagens da avaliação. Elas foram inventadas, e o zero só vale para elas.
- [ ] A chave é só desta instalação e tem limite de gasto.
- [ ] Você leu por quanto tempo o provedor guarda as conversas.
- [ ] No painel, Configurações, Situação diz "Ligada".

## 5. E-mail

- [ ] O provedor foi escolhido, e o domínio, verificado nele.
- [ ] A ligação com ele foi escrita e testada, em `src/server/modules/email/`.
- [ ] Um convite e um "Esqueci a senha" chegaram à caixa de entrada, e não ao spam.

Dá para começar sem isto com um negócio em que só o dono usa o painel. Se ele esquecer a senha, [você gera um link novo](RUNBOOK.md#uma-senha-ou-chave-vazou).

## 6. Cada negócio novo

A ordem importa. Quem é dono faz os passos 2 a 6 pelo painel, no computador ou no celular.

1. **Crie o negócio** com [`business:create`](DEPLOY.md#o-primeiro-negócio) e mande o link só ao dono.
2. **Configurações, Dados do negócio e Funcionamento.** O robô responde com o endereço e as formas de pagamento que estiverem ali. O funcionamento vem antes dos profissionais: cada um começa com o horário do negócio daquele momento.
3. **Serviços,** com duração e preço. Depois, **Profissionais,** com os serviços e o horário de cada um. Sem os dois, nenhum horário aparece.
4. **Configurações, WhatsApp e lembretes.** Começa sem nenhum lembrete: crie ao menos um.
5. **Configurações, Regras de agendamento, Robô, Respostas prontas e Privacidade.** Os padrões servem para começar.
6. **Passe para a Agenda o que já está marcado** no papel ou em outro sistema. O que não estiver lá, o robô oferece a outra pessoa.
7. **Você liga o número** ([WHATSAPP](WHATSAPP.md#3-ligar-o-número-ao-negócio)).
8. **Ensaiem juntos,** do celular do dono: marcar, remarcar e cancelar pela conversa e em `https://SEU-DOMÍNIO/agendar/ENDEREÇO`, e uma pergunta que o robô não saiba responder. Alguém da equipe responde por Atendimentos.
9. Só então divulgue o link e o número.

## 7. Primeira semana

Comece com um negócio só, de alguém que aceite avisar quando algo parecer estranho.

- [ ] Todo dia, `docker compose ps` mostra tudo `(healthy)`, menos o `proxy`, que não tem checagem, e a cópia mais nova do banco fora do servidor tem menos de oito horas.
- [ ] Todo dia, `docker compose run --rm admin npm run outbox:dead` não lista nada, ou o que lista tem explicação.
- [ ] Todo dia, a agenda do painel bate com quem apareceu.
- [ ] Ninguém ficou esperando em Atendimentos.
- [ ] O gasto na Meta e na IA está perto do esperado ([quanto custa](WHATSAPP.md#quanto-custa)).
- [ ] Quem atende sabe assumir uma conversa e devolvê-la ao robô.

**O que vai acontecer pela primeira vez com ele** está em [PROGRESS](PROGRESS.md#o-que-não-foi-testado): nenhuma mensagem do AgendaIA chegou a um telefone de verdade até hoje.
