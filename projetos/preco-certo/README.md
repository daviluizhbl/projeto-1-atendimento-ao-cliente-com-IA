# Preço certo

Quanto custa atender um negócio com o AgendaIA, e quanto cobrar por mês. É para o dono do projeto, antes de vender a primeira mensalidade: mostra para onde vai cada real, com quantos assinantes as contas se pagam e quais mudanças pesam de verdade.

```bash
npm test        # a conta, os campos, as frases e as medidas do robô
npm run page    # monta pagina/dist/index.html, que abre com dois cliques
```

Só a página precisa do esbuild, que já vem com o `npm ci` da raiz.

## O que a conta mostra

Com 20 assinantes a R$ 89 por mês, e o AgendaIA pagando as mensagens à Meta:

| Assinante | Horários por mês | A R$ 89 | Preço que paga as contas | Preço que deixa R$ 3.000 por mês |
| --- | --- | --- | --- | --- |
| 1 pessoa | 150 | sobram R$ 48 | R$ 38 | R$ 198 |
| 3 pessoas | 450 | prejuízo de R$ 8,91 | R$ 99 | R$ 259 |
| 8 pessoas | 1.200 | prejuízo de R$ 182 | R$ 283 | R$ 447 |

- **A maior despesa são as mensagens da Meta, e elas crescem com o movimento.** Um preço só perde dinheiro com quem marca mais de 411 horários por mês.
- **Quem paga a Meta decide a conta.** Se for o assinante, no cartão dele, o negócio de 3 pessoas passa de R$ 8,91 de prejuízo para R$ 58 de sobra. O AgendaIA já trabalha com uma conta do WhatsApp por negócio, então cabe. O Barbeiro.app cobra assim.
- **A IA quase não pesa** com o modelo mais barato: R$ 1,61 por mês. Com um vinte vezes mais caro, vira R$ 32.
- **Com poucos assinantes, quem come a mensalidade são o contador, o servidor e o INSS.** Eles vêm todo mês, com um assinante ou com cem.

Para 3 profissionais, quem já vende agenda com IA no WhatsApp cobra de R$ 49,90 a R$ 259 por mês.

## Como a conta é feita

- **Mensagens.** Cada horário leva os lembretes e, se não foi o robô que marcou, um aviso ou um código. As respostas do robô só são pagas depois das mil grátis de cada número. Quantas mensagens o robô manda até marcar foi medido no próprio código dele: 2 quando a pessoa diz tudo de uma vez, 7 pelo menu.
- **IA.** O tamanho do pedido também foi medido (de 6.987 a 8.316 letras). Quantos tokens isso dá e quanto o modelo pensa são estimativa.
- **Imposto.** Simples Nacional, Anexo III, com a tabela de 2027 e 2028. Para ficar nele, a conta supõe que você retira 28% da receita, ou um salário mínimo, e paga 11% de INSS.
- **Contas fixas.** Servidor, contador e domínio, divididos pelos assinantes.

O número de assinantes que paga as contas é achado por trechos: entre duas faixas de imposto, a sobra é uma reta. Um teste confere com a contagem de um em um.

Os preços, com as fontes, estão em [`src/research.ts`](src/research.ts) e aparecem na página. **Foram lidos em 28/12/2026 e mudam:** troque lá, ou nos campos da página.

## Limites

- **O AgendaIA nunca atendeu um negócio de verdade.** Quanto o robô conversa com gente real pode ser outra coisa.
- O preço da mensagem em reais vem de quem leu a tabela da Meta, que não consegui abrir. É de R$ 0,035. O valor em dólar que a documentação cita (US$ 0,0068) daria R$ 0,039 com o dólar a R$ 5,70.
- Ninguém mediu quantos assinantes cabem em um servidor. A conta usa um só.
- Não entram o seu trabalho (vender, instalar, tirar dúvida), quem atrasa, quem cancela e quanto custa trazer outro no lugar.
- Imposto é assunto de contador: a conta serve para decidir preço, e não para declarar.
- Não testado: celular de verdade e leitor de tela de verdade. A página foi usada no Chromium, por toque, mouse e teclado, de 320 a 1440 px e nos dois temas.
