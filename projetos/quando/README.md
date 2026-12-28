# Quando

Lê o dia e a hora do jeito que o brasileiro escreve no WhatsApp, e diz quando ficou em dúvida.

```ts
import { readWhen } from "./src/index.ts";

readWhen("não consigo quinta de manhã, pode ser sexta que vem depois das 15h?", {
  now: { date: "2027-03-03", time: "09:00" },
});
// quer:      sexta, 5 de março, a partir das 15h
// não serve: amanhã, de manhã
// dúvida:    "É sexta, 5 de março, ou sexta, 12 de março?"
```

Não usa IA, internet nem dependência: são regras, e a mesma frase dá sempre a mesma resposta, em menos de um milésimo de segundo.

## O que ele entende

| Assunto | Exemplos |
| --- | --- |
| Dia | "amanhã", "qui", "dia 10", "10/03", "semana que vem", "fim do mês", "daqui a 15 dias", "véspera de Natal" |
| Hora | "15h", "três e meia", "15 pras 4", "lá pelas 10", "depois das 18h", "entre 14 e 16h", "de manhãzinha" |
| Erro de digitação | "amnhã", "qiunta", "8 de feveeeiro", "vinte e cinnco" |
| Recusa | "não posso quinta", "menos quarta", "trabalho até as 18h" |
| Troca | "mudar de quinta para sexta, no mesmo horário" |
| O que não é pedido | "fui aí sábado passado", "tenho um casamento sábado" |

Quando a frase pode querer dizer duas coisas, ele escolhe a mais provável, avisa e já traz a pergunta pronta. São dúvidas: "sexta que vem", "às 7", "quinta, dia 10" quando dia 10 é quarta, "daqui a 15 dias", o dia que já passou e o que não existe.

## Como usar

```ts
const reading = readWhen(mensagem, {
  now: localNow("America/Sao_Paulo"),
  open: { from: "09:00", to: "19:59" }, // decide se "às 7" é da manhã ou da noite
  asked: "time", // só depois de perguntar a hora: aí "15" sozinho é uma hora
});
```

| Função | Para quê |
| --- | --- |
| `readWhen(texto, opções)` | A leitura: `wanted`, `unwanted`, `current`, `doubts`, `mentions`, `prefers` e `keeps` |
| `slotsThatFit(leitura, livres)` | Os horários livres que servem |
| `describe(opção, { today })` | "quinta, 4 de março, às 15h", para o cliente conferir |
| `answerTo(dúvida, resposta, { now })` | Qual das escolhas a pessoa quis: "a da outra semana", "da noite" |
| `settle(leitura, dúvida, escolha)` | A leitura com a dúvida resolvida |
| `exactDate(leitura)`, `exactTime(leitura)` | O dia e a hora, quando são um só |
| `nationalHolidays(ano)` | Os feriados nacionais |

## Escolhas que alguém pode querer mudar

- **A semana começa na segunda.** O calendário impresso começa no domingo, mas "semana que vem" dito no domingo é a de amanhã.
- **"Sexta que vem"** é a primeira sexta, com a dúvida avisada quando ela cai nesta semana. Dito na quinta, é a da outra semana, sem dúvida: para o dia seguinte se diz "amanhã". Não achei pesquisa que diga o que a maioria entende.
- **"Depois das 7"** fala da noite, e **"a partir das 7"**, da manhã.
- **"Lá pelas 15h"** aceita meia hora para cada lado.
- **"Não tem sexta?"** é um pedido educado, não uma recusa.

## Quanto dá para confiar

- **Contra outras bibliotecas,** em 155 mensagens que não foram usadas para escrever as regras: acertou 90,7% dos dias. A melhor das bibliotecas prontas, o chrono-node, acertou 60,5%. Os números, e o que eles não dizem, estão em [bench/RESULTADO.md](bench/RESULTADO.md).
- **844 frases escritas à mão,** com a leitura esperada de cada uma (`test/corpus.ts`).
- **Uma revisão independente** achou 18 tipos de erro na primeira versão, todos corrigidos. Depois dela escrevi mais dois lotes, 261 mensagens, só para procurar erro: 17 (6,5%) ainda saíram erradas ou pela metade, e também foram corrigidas. Espere uma taxa parecida nas frases que ninguém previu.
- **Mensagens sorteadas:** dia e hora ao acaso, ditos de dezenas de jeitos. Em 160 mil, nenhuma lida errada. Com um erro de digitação em cada, 96,8% foram lidas e nenhuma trocou de dia sem avisar.
- **Mensagem feita para travar:** 65 mil letras repetidas levam menos de um segundo, e uma mensagem comum, 0,2 milésimo.

**O que falta:** nenhuma mensagem de cliente de verdade passou por aqui, e as frases sorteadas saem de jeitos de falar que eu mesmo listei. Gíria de cada região é o ponto mais fraco. Data no passado só é ignorada: ele não diz qual foi. E "eu quinta e meu filho sexta" vira dois dias possíveis, sem dizer de quem é cada um.

## Comandos

Node 22.18 ou mais novo, que roda TypeScript direto.

| Comando | Para quê |
| --- | --- |
| `npm test` | Todos os testes, em uns 5 segundos |
| `npm run page` | Monta a página de demonstração em `pagina/dist/index.html` |
| `npm run bench` | Repete a comparação (antes, `npm install` em `bench/`) |

## De onde vieram as regras

- [chrono-node](https://github.com/wanasit/chrono/blob/v2.10.3/README.md), [HeidelTime](https://github.com/HeidelTime/heideltime/blob/master/doc/readme.txt), [CoppeTER](https://www.pesc.coppe.ufrj.br/uploadfile/publicacao/2258.pdf) e [Costa e Branco, 2012](https://www.portulanclarin.net/static/docs/lxtimeanalyzer/costa-branco-2012-tr.pdf): o que já se tentou em português. Quase tudo foi feito para notícia ou prontuário, não para conversa.
- [Azevedo, 2019 (PUCPR)](https://www.ppgia.pucpr.br/pt/arquivos/mestrado/dissertacoes/2019/Dissertacao_RafaelFariadeAzevedo.pdf): 0,92 de F1 em prontuários, para ter uma régua.
- Palavras que parecem datas ("caqui" e "daqui", "seguida" e "segunda"): busca nas 312 mil palavras do dicionário [VERO](https://github.com/wooorm/dictionaries/tree/main/dictionaries/pt), de Raimundo Santos Moura. O dicionário não vai junto, só a lista curta que saiu dele.
- Feriados nacionais: leis 662/1949, 6.802/1980 e 14.759/2023, conferidos com o [calendário da Anbima](https://www.anbima.com.br/feriados/fer_nacionais/2027.asp).
- [Em que dia a semana começa no Brasil](https://www.calendarr.com/brasil/qual-o-primeiro-dia-da-semana/).
