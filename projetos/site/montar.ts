import { fileURLToPath } from "node:url";
import { buildPage } from "../montar.ts";
import { productInTheBrowser } from "./demo/swaps.ts";

await buildPage({
  plugins: [productInTheBrowser],
  minify: true,
  tsconfig: fileURLToPath(new URL("../../tsconfig.json", import.meta.url)),
});
