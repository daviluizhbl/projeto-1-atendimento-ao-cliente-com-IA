# Encaixe

Um quebra-cabeça por dia com o problema que o AgendaIA resolve o dia todo: dar um horário a cada pedido, sem deixar buraco na agenda. Cada peça é um pedido de barbearia, dentista, pet shop, massagem, salão ou tatuagem, com o que a pessoa aceita. Quando a agenda fecha, as peças viram e formam um painel de azulejos, diferente a cada dia.

![Uma agenda fechada: o painel de azulejos com o nome de quem ficou em cada lugar](painel.png)

```bash
npm run page        # monta pagina/dist/index.html, que abre com dois cliques
npm test            # o motor e os 400 dias já escolhidos, em uns 20 segundos
npm run test:page   # joga a página em um navegador de verdade, por mouse, teclado e toque
```

O motor não depende de nada. A página usa o esbuild, e o teste dela, o Playwright: os dois já vêm com o `npm ci` da raiz.

## O que cada jogo garante

- **Uma solução só.** Uma busca conta as soluções e para quando acha a segunda. Um teste compara essa busca com a força bruta em jogos pequenos.
- **Dá para chegar a ela sem chutar.** Outro resolvedor joga como gente: encaixa quem só tem um lugar e, quando isso acaba, descarta lugares imaginando o que viria depois. Jogo em que ele trava não sai.
- **Nenhum recado sobra.** Os recados que não fazem falta são retirados um a um, enquanto a solução continuar única.
- **Ninguém repete a frase do outro** no mesmo jogo.
- **A dica ensina.** Ela diz o próximo passo e o motivo ("Às 9h com a Carla não dá: a Olga fica sem lugar") e, com alguém no lugar errado, manda tirar. Seguir só as dicas leva da agenda vazia à solução.

Os testes conferem isso nos 400 dias que já estão escolhidos em [`src/chosen.ts`](src/chosen.ts), até janeiro de 2028 (o dos recados que sobram, em um de cada oito dias). Depois deles o jogo continua, com o primeiro sorteio que servir, igual para todo mundo.

## A dificuldade

Segunda é o dia mais fácil, sábado é o mais difícil, e domingo tem a maior agenda. As médias dos 400 jogos:

| Dia | Nível | Pedidos | Esforço | Saídas a cada passo | Encaixes a imaginar, no pior caso |
| --- | --- | --- | --- | --- | --- |
| segunda | fácil | 7,6 | 0 | 2,2 | 0 |
| terça | leve | 8,9 | 0,3 | 2,0 | 0 |
| quarta | médio | 8,8 | 2,8 | 1,5 | 1 |
| quinta | firme | 9,8 | 6,1 | 1,4 | 1 |
| sexta | difícil | 10,7 | 10,6 | 1,4 | 2 |
| sábado | muito difícil | 11,8 | 17,9 | 1,4 | 3 |
| domingo | grande | 12,7 | 7,1 | 1,4 | 2 |

O esforço soma os passos que se fazem de cabeça até descartar os lugares errados. É a medida de [Pelánek para o sudoku](https://arxiv.org/pdf/1403.7373): somada à quantidade de saídas a cada momento, ela acompanhou o tempo de quem jogou com correlação de 0,74 e 0,88, nos dois conjuntos de dados dele. Contar as tentativas de um programa, que é o caminho mais comum, ficou em 0,16 e 0,25.

Para escolher de novo, por exemplo depois de mudar as frases ou os níveis: `node tools/choose.ts 400`, que leva uns 4 minutos. Ele sorteia vários jogos bons para cada dia e fica com o de recados mais variados. Sem isso, os testes acusam que a lista não serve mais.

## O que veio da pesquisa

- **Um por dia, igual para todos, com treino à parte.** É o formato do [Patches, do LinkedIn](https://news.linkedin.com/2026/LinkedIn-Announces-Patches-A-New-Thinking-Oriented-Game-Inspired-by-Zip/LinkedIn-Announces-Patches-A-New-Thinking-Oriented-Game-Inspired-by-Zip), que também cobre um quadro sem deixar buraco. Pelo número do próprio LinkedIn, 86% de quem joga lá volta no dia seguinte.
- **Já existe um jogo parecido,** o [Agenda Lotada](https://wisechecker.com/?p=68853), com uma sala só e as reuniões da semana. Nele, a solução é única só na sexta. Aqui são várias pessoas atendendo, a agenda não pode ter buraco, e a solução é sempre uma.
- **Tudo o que se arrasta também se faz com dois toques,** como pede a [WCAG 2.5.7](https://www.w3.org/WAI/WCAG22/Understanding/dragging-movements). No celular o dedo só rola a página. No teclado, a agenda segue o [padrão de grade](https://www.w3.org/WAI/ARIA/apg/patterns/grid/).
- **Os azulejos são módulos que giram,** a ideia que Sébastien Truchet descreveu em 1704: 7 desenhos, 4 jeitos de girar e 3 combinações de cor.

## Onde mora cada coisa

- `src/generate.ts` sorteia a agenda pronta, recorta em pedidos e escreve os recados. `src/search.ts` conta soluções. `src/reason.ts` resolve como gente e mede. `src/hint.ts` transforma o raciocínio em dica.
- `src/daily.ts` tem os níveis e o jogo de cada dia. `src/casts.ts`, os nomes e serviços. `src/words.ts`, as frases.
- `src/play.ts` são as jogadas, `src/record.ts` o que fica guardado e `src/tiles.ts` os azulejos.
- `pagina/` é só tela: `board.ts` a agenda, `page.ts` o resto, `store.ts` o que lê e grava no aparelho.

## Limites

- **Ninguém jogou ainda.** A ordem de dificuldade é a do cálculo. Só o tempo de gente de verdade diz se o sábado não passou do ponto.
- O histórico fica só no aparelho: limpar os dados do navegador apaga os dias fechados, e outro aparelho começa do zero.
- O dia é o do relógio de quem joga. Quem adianta o relógio vê o jogo de amanhã.
- Mudar o sorteio muda os jogos que já saíram: quem abrir um dia antigo verá outro.
- Não testado: celular de verdade, leitor de tela de verdade, Safari e Firefox. A página foi jogada no Chromium por mouse, teclado e toque, de 320 a 1440 px e nos dois temas, sem nenhum problema apontado pelo axe em cinco momentos do jogo.
