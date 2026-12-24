import type { TestProject } from "vitest/node";
import type { IsolatedEnv } from "./isolated-env";
import { recreateDatabase } from "./recreate-database";

export default function globalSetup({ config }: TestProject): Promise<void> {
  return recreateDatabase(config.env as IsolatedEnv);
}
