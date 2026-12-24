import { expect, it } from "vitest";
import { GET } from "@/app/health/route";

it("responde ok com banco e Redis de pé", async () => {
  const response = await GET(new Request("http://localhost:3000/health"));
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({
    status: "ok",
    checks: { database: "ok", redis: "ok" },
  });
});
