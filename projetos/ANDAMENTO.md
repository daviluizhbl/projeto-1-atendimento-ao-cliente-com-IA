# Andamento

Atualizado em 28/12/2026. Quem continuar começa por aqui.

## Regras destes projetos

- Ficam em `projetos/`, sem mudar o código do AgendaIA.
- O lint, a formatação e os tipos da raiz valem para eles: `npm run lint`, `npm run format:check` e `npm run typecheck`. Os testes rodam com `node --test`, na pasta de cada um.
- O repositório é público: nada de dado pessoal nem de segredo.

## 1. Quando (`projetos/quando`): pronto

Biblioteca, 72 testes, comparação com outras (`bench/RESULTADO.md`), página de demonstração (`npm run page`) e README.

Não testado: mensagem de cliente de verdade; celular de verdade (a página foi conferida no Chromium em 390, 720 e 1200 px, nos dois temas).

Ideia que ficou: trocar o `when.ts` do AgendaIA por ele. É mudança no produto, então é decisão do dono, em uma fase própria.

## 2. Quanto custa a falta (`projetos/custo-da-falta`): pronto

Calculadora com página (`npm run page`), 16 testes, pesquisa com fontes lidas uma a uma e README. A página de cada projeto é montada por `projetos/montar.ts`.

Não testado: celular e leitor de tela de verdade. Não achado: taxa de faltas medida em salão no Brasil, nem estudo sobre cobrar sinal.

## Próximos

3. `site`: página de apresentação do AgendaIA, com uma conversa que funciona no navegador.
4. `preco-certo`: quanto custa atender um negócio e quanto cobrar.
5. `encaixe`: quebra-cabeça diário de agenda.
6. `mes-cheio`: milhares de clientes simulados contra o AgendaIA de verdade.
