import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "@/generated/prisma/client";

/**
 * Cria um cliente Prisma. No app, use withTenant ou withSystem; isto aqui é exportado só
 * para o seed e os testes, que entram como dono do banco.
 */
export function createPrismaClient(connectionString: string): PrismaClient {
  const adapter = new PrismaPg({
    connectionString,
    // Não remova: o adapter troca o offset do timestamptz por +00:00 sem converter. Se a
    // sessão não estiver em UTC, todo horário é gravado errado, sem erro nenhum.
    options: "-c TimeZone=UTC",
    connectionTimeoutMillis: 5_000,
  });
  // Mensagem mínima: a detalhada repete os argumentos da consulta, com dado pessoal. O erro
  // de validação ignora esta opção e é tratado em withTenant e withSystem.
  return new PrismaClient({ adapter, errorFormat: "minimal" });
}
