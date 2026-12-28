# Andamento

Atualizado em 28/12/2026. Quem continuar começa por aqui.

## Regras destes projetos

- Ficam em `projetos/`, sem mudar o código do AgendaIA.
- O lint, a formatação e os tipos da raiz valem para eles: `npm run lint`, `npm run format:check` e `npm run typecheck`. Os testes rodam com `node --test`, na pasta de cada um.
- O repositório é público: nada de dado pessoal nem de segredo.

## 1. Quando (`projetos/quando`): pronto

Biblioteca, 96 testes, comparação com outras (`bench/RESULTADO.md`), página de demonstração (`npm run page`) e README.

Não testado: mensagem de cliente de verdade; celular de verdade (a página foi conferida no Chromium em 390, 720 e 1200 px, nos dois temas).

Ideia que ficou: trocar o `when.ts` do AgendaIA por ele. É mudança no produto, então é decisão do dono, em uma fase própria.

## 2. Quanto custa a falta (`projetos/custo-da-falta`): pronto

Calculadora com página (`npm run page`), 22 testes, pesquisa com fontes lidas uma a uma e README. A página de cada projeto é montada por `projetos/montar.ts`.

Não testado: celular e leitor de tela de verdade. Não achado: taxa de faltas medida em salão no Brasil, nem estudo sobre cobrar sinal.

## 3. Site (`projetos/site`): pronto, sem hospedagem

Página de apresentação com o código do AgendaIA rodando no navegador (`npm run page`), 46 testes e README.

Passou por uma revisão independente, com 15 achados, todos corrigidos. O maior: a página falava da lista de espera como se já desse para usar, e ainda falta a tela dela.

Falta o dono decidir: o contato (`CONTACT`, em `pagina/page.ts`), o endereço e o preço. Não testado: celular e leitor de tela de verdade.

Se um teste daqui quebrar depois de uma mudança no produto, é porque a demonstração não conhece a novidade: ver "Como a conversa funciona sem servidor" no README.

## 4. Preço certo (`projetos/preco-certo`): pronto

Conta do custo e do preço da mensalidade, com página (`npm run page`), 26 testes e fontes. O resultado principal: a R$ 89, um negócio de 3 pessoas dá prejuízo se o AgendaIA pagar as mensagens à Meta, e dá lucro se o assinante pagar.

Não testado: celular e leitor de tela de verdade. Não medido: quanto o robô conversa com gente real e quantos assinantes cabem em um servidor.

## 5. Encaixe (`projetos/encaixe`): pronto, sem hospedagem

Quebra-cabeça diário com 400 dias já escolhidos, página (`npm run page`), 42 testes do motor, 13 testes que jogam a página no navegador (`npm run test:page`) e README.

Não testado: ninguém jogou ainda, então a dificuldade é a do cálculo; celular e leitor de tela de verdade; Safari e Firefox.

## Próximos

6. `mes-cheio`: milhares de clientes simulados contra o AgendaIA de verdade.
