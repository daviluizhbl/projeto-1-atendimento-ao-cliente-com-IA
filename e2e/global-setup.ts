import { seedDemo } from "../prisma/seed";
import { createPrismaClient } from "../src/server/platform/db/connection";
import { isolatedEnv } from "../tests/support/isolated-env";
import { recreateDatabase } from "../tests/support/recreate-database";

export default async function globalSetup(): Promise<void> {
  const env = isolatedEnv("e2e");
  await recreateDatabase(env);

  const prisma = createPrismaClient(env.DATABASE_ADMIN_URL);
  try {
    await seedDemo(prisma);
  } finally {
    await prisma.$disconnect();
  }
}
