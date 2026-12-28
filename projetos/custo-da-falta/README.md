# Quanto custa a falta

Calculadora do prejuízo de quem marca horário e não aparece. A pessoa informa cinco números e vê quanto perde por mês, quanto disso é acaso, quanto um lembrete devolveria e em quanto tempo dá para saber se ele funcionou.

```bash
npm test        # a conta, as frases, a leitura dos campos e as fontes
npm run page    # monta pagina/dist/index.html, que abre com dois cliques
```

Só a página precisa do esbuild, que já vem com o `npm ci` da raiz.

## Por que outra calculadora

As que existem multiplicam as faltas pelo preço cheio e supõem que 15% a 25% dos clientes faltam. Isso assusta mais do que informa. Esta faz diferente:

- **Conta o que sobraria do atendimento, e não o preço.** Na falta não se paga a comissão nem se usa o produto.
- **Desconta a falta em que entrou outro cliente.**
- **Mostra o acaso.** Com 10 faltas em 240 horários, as próximas quatro semanas podem ter de 5 a 16 sem nada ter mudado.
- **Usa a margem dos estudos, e não um número só.** O lembrete cortou de 18% a 32% das faltas.
- **Diz quando dá para acreditar no resultado.** Nesse mesmo exemplo, seriam 20 meses antes e 20 depois.

## O que a pesquisa diz

| O quê | Número | Fonte |
| --- | --- | --- |
| Faltas em salões de 15 cidades dos EUA | 0,98% a 2,37% | [Booksy, 2021](https://www.salontoday.com/news/no-shows-does-your-city-have-a-high-rate) |
| Faltas em salões e em clínicas de estética | 3% e 5% | [Zenoti, 2025](https://www.zenoti.com/en-uk/thecheckin/salon-booking-survey-data) |
| Faltas em consultas, média de 105 estudos | 23% | [Dantas e outros, 2018](https://doi.org/10.1016/j.healthpol.2018.02.002) |
| Faltas em quatro ambulatórios de São Paulo | 25,6% sem lembrete, 19,4% com SMS | [da Costa e outros, 2010](https://doi.org/10.1016/j.ijmedinf.2009.09.001), pela tabela de [Hasvold e Wootton](https://pmc.ncbi.nlm.nih.gov/articles/PMC3188816/) |
| Queda com mensagem de texto | 25% (margem de 18% a 32%), 16 estudos | [Robotham e outros, 2016](https://pmc.ncbi.nlm.nih.gov/articles/PMC5093388/) |
| Queda com lembrete automático e com ligação de alguém | 29% e 39% | [Hasvold e Wootton, 2011](https://pmc.ncbi.nlm.nih.gov/articles/PMC3188816/) |
| Por que faltaram, em consultas no Reino Unido | 44 de 89 esqueceram; 24 de 81 tentaram muito desmarcar | [Neal e outros, 2005](https://doi.org/10.1186/1471-2296-6-47): só 31,6% dos que faltaram responderam |
| Avisos de vaga mais cedo que foram aceitos | 8,3% de 177 mil | [Chung e outros, 2020](https://www.jmir.org/2020/6/e16451) |
| Vagas da lista de espera preenchidas, nos sistemas com melhor resultado | 38,8% | [JMIR, 2026](https://www.jmir.org/2026/1/e90091) |

O que não achei: taxa de faltas medida em salão ou barbearia no Brasil, estudo de lembrete feito fora da saúde e estudo que meça o efeito de cobrar sinal. A página diz isso com todas as letras.

## Como a conta é feita

- **Perda:** (faltas − preenchidas) × preço × (1 − parte que não se gasta). De quatro semanas para um mês, multiplica por 30,4 ÷ 28.
- **Acaso:** a contagem do próximo período segue uma beta-binomial com a priori de Jeffreys. Ela junta o acaso de quem vai faltar e o de a sua contagem ter sido de um mês bom ou ruim. A faixa cobre 8 de cada 10 períodos.
- **Lembrete:** a perda × 18% a 32%, menos 4 centavos por horário marcado (US$ 0,0068 por mensagem de utilidade no WhatsApp, a R$ 5,70, para cima; as fontes estão em [`preco-certo`](../preco-certo/)). Evitar uma falta que seria preenchida não devolve nada, e a conta desconta isso.
- **Quando dá para notar:** o poder de um teste de duas proporções, com 95% de confiança e 80% de chance de notar uma queda de 25%.

Os testes conferem a faixa por outro caminho de cálculo e a chance de notar repetindo a comparação quatro mil vezes com sorteios.

## Limites

- Quem falta e volta outro dia só atrasa o dinheiro; quem some de vez custa mais que um atendimento. Nenhum dos dois entra.
- A queda de 25% vem de clínicas e hospitais. No salão pode ser outra.
- Os três exemplos da página são inventados, e ela avisa.
- Não testado: celular de verdade e leitor de tela de verdade. A página foi usada no Chromium, por toque, mouse e teclado, de 320 a 1440 px e nos dois temas.
