# Ligar o WhatsApp e a IA

O AgendaIA roda sem nada disto: o negócio de exemplo usa um canal simulado, e regras simples fazem o papel da IA. Este guia é para quando houver conta na Meta e chave de IA.

> **Ainda não foi testado de verdade.** O código segue a documentação da Meta (Graph API `v27.0`) e foi conferido contra servidores de imitação. Nenhuma mensagem chegou a um telefone, e o prompt nunca rodou em um modelo real. Comece por um número de teste, com o seu próprio telefone do outro lado.
>
> **Este é um dos passos para atender clientes, e não o último.** A lista inteira está em [GO_LIVE](GO_LIVE.md).

## O que só você consegue providenciar

| O quê | Onde | Repare |
| --- | --- | --- |
| Um app com o produto WhatsApp | [Painel de apps da Meta](https://developers.facebook.com/apps) | Em modo de desenvolvimento, alguns avisos não chegam: publique o app |
| A conta do WhatsApp e o número de cada negócio | [Primeiros passos](https://developers.facebook.com/documentation/business-messaging/whatsapp/get-started) | A verificação da empresa é à parte e tem prazo próprio. O número não pode continuar em uso no celular: veja [Cuidados](#cuidados) |
| Os sete modelos de mensagem aprovados | Gerenciador do WhatsApp | A análise leva [até 24 horas](https://developers.facebook.com/documentation/business-messaging/whatsapp/templates/template-review/), segundo a Meta |
| Uma forma de pagamento na conta | [Central de cobrança](https://business.facebook.com/latest/billing_hub/) | Sem ela, as respostas param depois das mil gratuitas do mês |
| Uma chave de API da Anthropic ou da OpenAI | Painel do provedor | Só para a IA. Sem ela, o cliente é atendido pelo menu |

## 1. Variáveis de ambiente

Em produção, vão em `deploy/.env`, e passam a valer com `sh update.sh`. Na sua máquina, vão no `.env`. Nunca no `.env.example`, que fica no repositório.

| Variável | De onde vem |
| --- | --- |
| `WHATSAPP_APP_SECRET` | Painel do app, em Configurações do app > Básico (*App settings > Basic*) |
| `WHATSAPP_VERIFY_TOKEN` | Você inventa. `openssl rand -hex 24` gera um bom |
| `WHATSAPP_ACCESS_TOKEN` | [Token de um usuário do sistema](https://developers.facebook.com/documentation/business-messaging/whatsapp/access-tokens), com a permissão `whatsapp_business_messaging`. O token temporário do painel vence em pouco tempo |
| `WHATSAPP_API_VERSION` | `v27.0`, a versão para a qual o código foi escrito |

O token é um só para a instalação inteira: esse usuário do sistema precisa ter acesso à conta do WhatsApp de cada negócio atendido.

## 2. Webhook

O app precisa estar no ar, em um endereço `https`.

1. No painel do app, em WhatsApp > Configuração (*Configuration*), informe a URL `https://SEU-DOMINIO/api/webhooks/whatsapp` e o `WHATSAPP_VERIFY_TOKEN`. Ao salvar, a Meta confere o endereço na hora.
2. Assine só o campo `messages`. Os outros seriam ignorados.
3. Inscreva o app na conta do WhatsApp de cada negócio, ou as mensagens dela não chegam. O token deste comando precisa também da permissão `whatsapp_business_management`:

```bash
curl -X POST "https://graph.facebook.com/v27.0/ID_DA_CONTA/subscribed_apps" \
  -H "Authorization: Bearer $WHATSAPP_ACCESS_TOKEN"
```

## 3. Ligar o número ao negócio

```bash
docker compose run --rm admin npm run channel:register -- barbearia-do-largo 123456789012345 "(11) 3000-0000"
```

São o endereço (slug) do negócio, o ID do número na Meta (*phone number ID*, que não é o telefone) e o telefone que aparece para as pessoas. O comando roda no servidor, em `deploy/`; na sua máquina, comece do `npm`.

- **É ação da plataforma,** com o dono do banco (`DATABASE_ADMIN_URL`). Quem registrasse o número de outro negócio leria as conversas dele, e por isso não há como fazer isto pelo painel.
- **Um número por negócio.** O comando desliga os outros dele, inclusive o simulado.

## 4. Modelos de mensagem

Passadas 24 horas da última mensagem do cliente, o WhatsApp só entrega modelos aprovados. Cadastre estes sete em cada conta, no idioma **Português (BR)** (`pt_BR`), com o nome e o texto exatos. Um teste confere que são os mesmos do código (`messaging/wording.ts`); mudar um deles exige nova aprovação.

| Variável | O que é | Exemplo para a análise |
| --- | --- | --- |
| `{{1}}` | Nome do negócio | Barbearia do Largo |
| `{{2}}` | Serviço | Corte |
| `{{3}}` | Profissional | Rita |
| `{{4}}` | Dia e hora | quinta-feira, 04/03, às 15:30 |
| `{{5}}` | Preço | 50 reais (a Meta lista o `$` entre os motivos de recusa) |
| `{{6}}` | Até quando responder | 16:00 |

Os seis primeiros são da categoria **Utilidade**.

### `agendaia_lembrete`

> Olá! Lembrete do seu horário em {{1}}: {{2}} com {{3}}, {{4}}. Para não receber lembretes, responda PARAR.

### `agendaia_confirmacao`

> Olá! Você tem horário em {{1}}: {{2}} com {{3}}, {{4}}. Podemos contar com você? Responda SIM ou NÃO. Para não receber lembretes, responda PARAR.

### `agendaia_vaga`

> Olá! Abriu um horário em {{1}}: {{2}} com {{3}}, {{4}}, por {{5}}. Quer ficar com ele? Responda SIM ou NÃO até as {{6}}. O horário é de quem confirmar primeiro.

Só vai para quem pediu para esperar uma vaga. Mesmo assim a Meta pode reclassificá-lo como marketing, que custa mais e tem limite por pessoa.

### `agendaia_marcado`

> Olá! Seu horário em {{1}} está marcado: {{2}} com {{3}}, {{4}}. Para remarcar ou cancelar, responda por aqui.

### `agendaia_remarcado`

> Olá! Seu horário em {{1}} mudou. Agora é {{2}} com {{3}}, {{4}}. Se não puder, responda por aqui.

### `agendaia_cancelado`

> Olá! Seu horário em {{1}} foi cancelado: {{2}} com {{3}}, {{4}}. Para marcar outro, responda por aqui.

### `agendaia_codigo`

Categoria **Autenticação**, com o botão de copiar código. O texto é da própria Meta. Marque a recomendação de segurança e a validade de 10 minutos, que é a do código.

## 5. IA

| Variável | Valor |
| --- | --- |
| `AI_PROVIDER` | `anthropic` ou `openai`. `off` desliga; `fake` são regras simples, só para desenvolvimento: em produção, o sistema não sobe com ele |
| `AI_MODEL` | O ID do modelo. Ele precisa aceitar saída JSON com schema (*structured outputs*) e, na Anthropic, o parâmetro `effort` |
| `ANTHROPIC_API_KEY` ou `OPENAI_API_KEY` | A chave do provedor escolhido |
| `AI_INPUT_PRICE_PER_MTOK` e `AI_OUTPUT_PRICE_PER_MTOK` | Opcionais: os preços do modelo, para `ai_runs` estimar o custo de cada chamada |

Valem com `sh update.sh`; na sua máquina, reinicie o worker, que é quem fala com a IA. Cada negócio ainda pode desligá-la no painel, em Configurações, Robô.

**Antes de atender clientes com ela,** avalie o modelo: `npm run eval` passa por ele 155 mensagens rotuladas e conta os erros críticos, com meta zero. O passo a passo está em [evals/README.md](../evals/README.md). Nenhum modelo foi avaliado até aqui.

## 6. Conferir

Com os dois processos no ar, do seu telefone:

1. Escreva "oi". Chega o menu.
2. Marque um horário para hoje e responda SIM ao resumo. Em até 30 segundos ele aparece na agenda do dia, no painel.
3. Escreva "remarcar" e depois "cancelar".
4. Escreva "atendente". Com o painel aberto como dono, em até 15 segundos aparece o aviso amarelo de que uma conversa espera pela equipe. Responda por lá.
5. Marque pelo painel um horário para esse telefone. Chega o modelo `agendaia_marcado`.
6. Abra o link da página pública e confirme o telefone. Chega o modelo `agendaia_codigo`.

| Sintoma | O que olhar |
| --- | --- |
| A Meta não aceita a URL do webhook | O app está fora do ar, ou o `WHATSAPP_VERIFY_TOKEN` é outro |
| O webhook responde 503 `webhook_off` | Falta `WHATSAPP_APP_SECRET` |
| O webhook responde 401 `not_from_meta` | O `WHATSAPP_APP_SECRET` é de outro app |
| Responde 200, e nada acontece | O log avisa "webhook de um número que não atende ninguém": repita o passo 3 com o ID certo |
| A mensagem entra, e a resposta não sai | O worker está parado (`/health` mostra a fila em `down`) ou o envio falha: veja Configurações, Situação |

No painel, Configurações, Situação mostra o que o sistema desistiu de enviar e o que a Meta aceitou e depois não entregou. Corrigida a causa, dá para tentar de novo por ali. Quem cuida do servidor vê o de todos os negócios e devolve à fila de uma vez: veja [RUNBOOK](RUNBOOK.md#mensagens-que-o-sistema-desistiu-de-enviar). Os [códigos da Meta](https://developers.facebook.com/documentation/business-messaging/whatsapp/support/error-codes) mais comuns:

| Código | Quer dizer |
| --- | --- |
| `messaging_unavailable` | Falta o `WHATSAPP_ACCESS_TOKEN` |
| `daily_message_limit` | As mensagens pagas do dia acabaram. Aumente o limite em Configurações, WhatsApp e lembretes, e mande de novo |
| `meta_190` | O token venceu ou foi revogado |
| `meta_130403` | O negócio bloqueou essa pessoa no WhatsApp. Desbloqueada, ela volta a receber |
| `meta_131026` | O WhatsApp não entrega nesse número: não tem conta, não aceitou os termos novos ou usa uma versão antiga do aplicativo |
| `meta_131030` | Número de teste: cadastre antes o telefone de quem vai receber |
| `meta_131047` | Passaram 24 horas da última mensagem do cliente |
| `meta_132001` | O modelo não existe nesta conta, com este nome e idioma, ou não foi aprovado |

## Quanto custa

Conferido em 24/12/2026 na [página de preços da Meta](https://developers.facebook.com/documentation/business-messaging/whatsapp/pricing), onde está a tabela oficial em reais. Os valores mudam: confira antes de ligar.

- **Respostas dentro das 24 horas,** do robô ou da equipe: mil por mês sem custo em cada número. Dali em diante são cobradas, desde 01/10/2026.
- **Modelos** (lembrete, vaga, aviso e código): cobrados sempre.
- **Quanto:** para o Brasil, a Meta cita 0,68 centavo de dólar por mensagem de utilidade ou de autenticação. A resposta comum custa o mesmo.

Um agendamento por conversa gasta de duas mensagens, quando a pessoa diz tudo de uma vez, a sete, passando por todas as perguntas. Depois vêm os lembretes.

**Códigos por telefone:** são no máximo cinco por hora em cada telefone e vinte a cada quinze minutos em cada endereço de internet. Contra quem ataca de muitos endereços, o que segura a conta é o teto diário.

**Teto diário:** cada negócio manda até 500 modelos por dia, cerca de 3,40 dólares, e no máximo metade em códigos. O número se muda em Configurações, WhatsApp e lembretes, de 10 a 10.000. Resposta a quem escreveu não entra na conta.

**IA:** só é chamada quando as palavras-chave não entendem a mensagem, no máximo 60 vezes por dia em cada conversa.

## Cuidados

- **Um número só para o robô.** A Meta permite manter o mesmo número no aplicativo WhatsApp Business ([coexistência](https://developers.facebook.com/documentation/business-messaging/whatsapp/embedded-signup/onboarding-business-app-users)). Não use assim: o AgendaIA não vê o que a equipe responde pelo celular, e o robô falaria ao mesmo tempo.
- **Relógio certo no servidor.** O "sim" só vale se foi escrito depois do resumo, e a conta compara o relógio do servidor com o da Meta. Adiantado, o robô pergunta de novo sem necessidade; atrasado, poderia aceitar um "sim" de antes. Mantenha a sincronização automática (NTP) ligada.
- **O que sai daqui.** O texto do cliente passa pela Meta. Com a IA ligada, vai também ao provedor dela: as mensagens novas, até dez das últimas 24 horas, os serviços e os nomes dos profissionais. O telefone e o nome do cadastro não vão, mas a pessoa pode escrevê-los. Antes de usar com clientes reais, confira o contrato de tratamento de dados do provedor e por quanto tempo ele guarda o que recebe.
- **Termos da Meta.** Assistentes de IA de uso geral têm [regra e preço próprios](https://developers.facebook.com/documentation/business-messaging/whatsapp/pricing/ai-providers). O AgendaIA só responde sobre a agenda do negócio procurado; confirme nos [termos](https://www.whatsapp.com/legal/business-solution-terms/) que isso segue sendo atendimento comum.
- **O ID de mensagem da Meta** (`wamid`) traz o telefone do cliente codificado. Só existe na tabela `messages`: não o copie para log, planilha nem chamado de suporte.
