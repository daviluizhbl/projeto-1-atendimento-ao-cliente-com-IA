import assert from "node:assert/strict";
import { test } from "node:test";
import { readWhen } from "../src/index.ts";

const now = { date: "2027-03-03", time: "09:00" };

/** O menor de três tempos: é o que menos sofre com o que mais a máquina estiver fazendo. */
function timeOf(text: string): number {
  const times = [1, 2, 3].map(() => {
    const start = performance.now();
    readWhen(text, { now });
    return performance.now() - start;
  });
  return Math.min(...times);
}

// Mensagem de cliente chega de fora: nenhuma pode prender o processo. Cada trecho repete o que
// faria uma expressão regular mal escrita voltar atrás sem parar.
const REPEATED = {
  números: "1 ",
  "números com barra": "1/",
  "horas por extenso": "vinte e ",
  "dias da semana": "segunda a sexta ",
  negações: "não sexta ",
  "negações sem dia": "não da ",
  mudanças: "de quinta para sexta ",
  faixas: "entre 10 e ",
  "espaços e vírgulas": " , ",
  "semanas dentro de semanas": "semana de ",
  letras: "a",
  feriados: "sexta feira santa ",
  despedidas: "obrigada até sexta ",
  esperas: "daqui a 2h e ",
  frase: "Oi, tem horário quinta depois das 15h? Não posso sexta de manhã. ",
};

for (const [name, piece] of Object.entries(REPEATED)) {
  void test(`dobrar uma mensagem gigante de ${name} dobra o tempo, não quadruplica`, () => {
    const sized = (length: number) => piece.repeat(Math.ceil(length / piece.length));
    timeOf(sized(2_000));
    const [small, large] = [timeOf(sized(8_000)), timeOf(sized(32_000))];
    // Quatro vezes o tamanho: linear dá 4, quadrático dá 16.
    assert.ok(
      large < 60 || large / small < 9,
      `8 mil letras em ${small.toFixed(0)} ms, 32 mil em ${large.toFixed(0)} ms`,
    );
  });
}

void test("muitos dias seguidos de muitas horas não viram todos os pares", () => {
  const text = "sexta ou ".repeat(3_000) + "às 8h ou ".repeat(3_000);
  assert.ok(timeOf(text) < 1_000);
  assert.ok(readWhen(text, { now }).wanted.length < 1_000);
});
