import { isolatedEnv } from "./isolated-env";
import { recreateDatabase } from "./recreate-database";

export default function globalSetup(): Promise<void> {
  return recreateDatabase(isolatedEnv("integration"));
}
