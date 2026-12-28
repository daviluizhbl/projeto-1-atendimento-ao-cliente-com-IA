# Site do AgendaIA

Página de apresentação com uma conversa que funciona. Quem visita escreve como um cliente escreveria no WhatsApp, e a agenda ao lado muda quando ele diz "sim".

```bash
npm test        # a conversa, o banco de mentira e as promessas da página
npm run page    # monta pagina/dist/index.html, que abre com dois cliques
```

O esbuild vem com o `npm ci` da raiz.

## Como a conversa funciona sem servidor

A página roda o código do AgendaIA, lido direto de `src/`: o robô, a busca de horários, as confirmações, a fila e os lembretes. Só o que depende do servidor é trocado, na hora de montar (`demo/swaps.ts`):

| No produto | Na página |
| --- | --- |
| Postgres, com Prisma | `demo/memory-db.ts`: tabelas em memória, com as chaves únicas, a trava contra dois atendimentos na mesma hora e transações que voltam atrás |
| Modelo de IA | `demo/reader.ts`: regras que devolvem o mesmo formato, conferido pelo mesmo schema. Conhecem os jeitos comuns de pedir cada serviço desta barbearia |
| WhatsApp | O canal simulado do próprio produto, que só guarda a mensagem |
| Worker | `Demo.work()`: atende a fila até não sobrar nada vencido |

Consulta que o produto passe a fazer e o banco de mentira não conheça vira erro no teste, não resposta errada na página. Um arquivo do produto que mude de lugar também.

Nada do que se escreve sai do aparelho: a página não chama servidor nenhum, só busca as letras no Google Fonts.

## O que os testes garantem

- **Nenhuma mudança na agenda sem o "sim".** Quarenta conversas sorteadas, com quarenta mensagens cada: marcar, mudar, cancelar ou confirmar presença só acontece depois do "sim" à pergunta aberta, e só no que ela dizia.
- **A abertura funciona em qualquer dia.** Cento e vinte datas e horas seguidas terminam na pergunta certa, com feriado, fim de semana e madrugada no meio.
- **O texto não promete mais do que a conversa faz.** Cada frase da seção "Reclamação, cobrança e saúde vão para uma pessoa" é enviada, e o teste confere quem respondeu. O mesmo vale para "ok" e "valeu", para pedido de desconto e para a conversa da véspera. O que o sistema ainda não tem, como a tela da lista de espera, só pode aparecer nos limites.

## Antes de pôr no ar

A página está pronta, mas ainda não foi hospedada. Falta decidir:

1. **O contato.** `CONTACT`, em `pagina/page.ts`, está vazio, e por isso o botão "Falar com quem fez" não aparece. Aceita um `mailto:` ou um link do WhatsApp.
2. **O nome e o endereço.** "AgendaIA" é o nome do projeto no repositório. Não pesquisei se a marca está livre.
3. **O preço.** A página diz que ainda não tem.

## Limites

- A leitura das frases é feita por regras, e a página avisa. Uma frase que um modelo de IA entenderia pode voltar como "não entendi". O próprio AgendaIA ainda não rodou com um modelo nem com o WhatsApp de verdade.
- As fotos são telas do sistema com a barbearia de exemplo. A conversa da foto foi ajustada no banco: a do seed traz uma sugestão que o robô não daria, porque "reclamar" vai direto para a equipe. Mudou a tela, a foto fica velha.
- Não testado: celular de verdade e leitor de tela de verdade. A página foi usada no Chromium, por toque, mouse e teclado, de 320 a 1440 px e nos dois temas. A auditoria automática de acessibilidade (axe) não achou problema.
