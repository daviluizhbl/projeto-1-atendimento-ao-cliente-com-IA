import type { PrismaClient } from "@/generated/prisma/client";
import { getEnv } from "../config/env";
import { singleton } from "../singleton";
import { createPrismaClient } from "./connection";

export const getPrisma = (): PrismaClient =>
  singleton("prisma", () => createPrismaClient(getEnv().DATABASE_URL));
