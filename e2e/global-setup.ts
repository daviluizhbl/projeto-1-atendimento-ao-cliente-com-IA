import { seedDemo } from "../prisma/seed";
import { isolatedEnv } from "../tests/support/isolated-env";
import { recreateDatabase } from "../tests/support/recreate-database";
import { seedFixtures, withDatabase } from "./fixtures";

export default async function globalSetup(): Promise<void> {
  await recreateDatabase(isolatedEnv("e2e"));
  await withDatabase(async (prisma) => {
    await seedDemo(prisma);
    await seedFixtures(prisma);
  });
}
