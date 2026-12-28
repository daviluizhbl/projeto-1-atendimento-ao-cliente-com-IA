# Comparação com o que já existe

Medida em 28/12/2026, com Node 22. Para repetir: `npm install` nesta pasta, uma vez, e `npm run bench` na de cima.

## Como foi medido

- **Mensagens de fora:** as 155 da avaliação do AgendaIA (`evals/`), rotuladas antes de o Quando existir. É o teste que vale: ele nunca foi usado para escrever as regras.
- **Certo** é devolver o dia (ou a hora) do rótulo. **Errado** é devolver outro, ou devolver um onde não havia nenhum. **Não leu** é haver e não devolver nada: o bot pergunta de novo.
- As duas bibliotecas foram chamadas em português, com a data de hoje de cada mensagem. Hora que o chrono-node só supôs não foi contada, nem a favor nem contra.

## Primeira rodada, antes de qualquer ajuste

| Dia, em 43 mensagens que têm um | Certo | Errado | Não leu |
| --- | --- | --- | --- |
| **Quando** | 39 (90,7%) | 1 | 4 |
| AgendaIA (`when.ts`) | 33 (76,7%) | 2 | 10 |
| chrono-node 2.10.3 (`pt`) | 26 (60,5%) | 9 | 15 |
| Microsoft Recognizers 1.3.1 | 0 | 0 | 43 |

| Hora, em 25 mensagens que têm uma | Certo | Errado | Não leu |
| --- | --- | --- | --- |
| **Quando** | 21 (84,0%) | 1 | 4 |
| AgendaIA (`when.ts`) | 18 (72,0%) | 0 | 7 |
| chrono-node 2.10.3 (`pt`) | 3 (12,0%) | 5 | 21 |
| Microsoft Recognizers 1.3.1 | 2 (8,0%) | 0 | 23 |

Os quatro dias não lidos são respostas como "sim" e "pode marcar", em que o dia só está na pergunta anterior. Nenhum leitor de texto os acharia.

## Depois dos ajustes

Olhando os erros dessa rodada, três regras mudaram ("em vez das 16h", "qta", "atenderão"). Hoje, depois também das correções da revisão independente, o Quando acerta 39 de 43 dias e 22 de 25 horas, sem nenhum errado. **Este número não vale como medida independente,** porque as mensagens já tinham sido vistas.

## O que esta comparação não diz

- São poucas mensagens, e foram escritas para testar um bot, não colhidas de conversas de verdade. Com 43 dias, a diferença entre 90,7% e 76,7% pode ser de umas seis mensagens.
- O leitor do AgendaIA lê uma forma por vez, de propósito: no produto, quem interpreta a mensagem é a IA, e ele só confere.
- O chrono-node lê vários idiomas e o próprio README avisa que o português é parcial. O Recognizers em JavaScript não devolveu nada para "amanhã", "10 de março" e "quinta-feira", conferido chamando a biblioteca direto.
- O `npm run bench` também mostra as frases do corpus do Quando. Ali ele acerta todas porque foi escrito para elas: serve para ver o que os outros não leem, não para comparar.
