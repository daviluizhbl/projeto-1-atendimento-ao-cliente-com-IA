import { describe, expect, it } from "vitest";
import { runInRequestContext } from "../request-context";
import { createLogger } from "./logger";

function captureLogs(write: (logger: ReturnType<typeof createLogger>) => void) {
  const lines: string[] = [];
  write(createLogger("info", { write: (line) => void lines.push(line) }));
  return lines.map((line) => JSON.parse(line) as Record<string, unknown>);
}

describe("logger", () => {
  it("marca cada linha com o correlation ID da requisição", () => {
    const [inside, outside] = captureLogs((logger) => {
      runInRequestContext({ correlationId: "req-12345678" }, () => logger.info("dentro"));
      logger.info("fora");
    });
    expect(inside).toMatchObject({ correlationId: "req-12345678", msg: "dentro" });
    expect(outside).not.toHaveProperty("correlationId");
  });

  it("censura dado pessoal e segredo que escapem para o log", () => {
    const output = JSON.stringify(
      captureLogs((logger) =>
        logger.info(
          {
            email: "ana@exemplo.com",
            customer: { id: "c1", name: "Ana", phone: "+5511900000001" },
            password: "minha-senha",
            session: { token: "abc123" },
            booking: { customerName: "Bia", customerPhone: "+5511900000002" },
            whatsappUserId: "BR.1234567890",
            block: { reason: "consulta da Carla" },
            pause: { label: "terapia" },
          },
          "ops",
        ),
      ),
    );
    expect(output).not.toMatch(/ana@exemplo|"Ana"|5511900000001|minha-senha|abc123/);
    expect(output).not.toMatch(/Bia|5511900000002|BR\.1234567890|Carla|terapia/);
    expect(output).toContain('"id":"c1"');
  });

  it("não copia propriedades extras do erro, que podem trazer valores da linha", () => {
    const error = Object.assign(new Error("registro duplicado", { cause: new Error("origem") }), {
      code: "P2002",
      meta: { detail: "Key (phone)=(+5511900000001) already exists" },
    });
    const [line] = captureLogs((logger) => logger.error({ err: error }, "falhou"));
    expect(line?.err).toMatchObject({
      type: "Error",
      message: "registro duplicado",
      code: "P2002",
      cause: { message: "origem" },
    });
    expect(JSON.stringify(line)).not.toContain("5511900000001");
  });
});
