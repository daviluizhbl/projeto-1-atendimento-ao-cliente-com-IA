import { isBeating } from "./heartbeat";

// O comando de verificação do contêiner do worker: sai com 0 se ele está trabalhando.
process.exit(isBeating() ? 0 : 1);
