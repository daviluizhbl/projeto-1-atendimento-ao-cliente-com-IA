/**
 * Um worker de verdade em processo próprio, para que o teste possa matá-lo no meio. O provedor
 * anota cada entrega em um arquivo, que sobrevive à morte do processo.
 */
import { appendFileSync } from "node:fs";
import { setTimeout as sleep } from "node:timers/promises";
import { createHandlers } from "@/worker/handlers";
import { startWorker } from "@/worker/start-worker";

const { WORKER_NOTES = "", WORKER_HANGS_AT, WORKER_SEND_MS = "0" } = process.env;

const note = (line: object) => appendFileSync(WORKER_NOTES, `${JSON.stringify(line)}\n`);

const forever = () => new Promise<never>(() => {});
let isHung = false;

/** Avisa e para aqui para sempre: é neste ponto que o teste mata o processo. */
async function hangAt(point: string): Promise<void> {
  if (WORKER_HANGS_AT !== point) return;
  isHung = true;
  note({ hangingAt: point });
  await forever();
}

const handlers = createHandlers(null);
const release = handlers["agenda.released"].finish;
const converse = handlers["conversation.received"].work;
if (!converse) throw new Error("As conversas não têm quem as trate.");

startWorker({
  sweepMs: 50,
  lockMs: 1_000,
  leaseMs: 2_000,
  resolveProvider: () => ({
    name: "fake",
    async send({ idempotencyKey }) {
      // Os outros eventos param junto: sem isto, eles ainda sairiam até a morte do processo.
      if (isHung) await forever();
      await hangAt("antes de enviar");
      await sleep(Number(WORKER_SEND_MS));
      note({ delivered: idempotencyKey });
      await hangAt("depois de enviar");
      return { externalId: idempotencyKey };
    },
  }),
  handlers: {
    ...handlers,
    "agenda.released": {
      async finish(db, event, sent) {
        await release?.(db, event, sent);
        await hangAt("antes do commit");
      },
    },
    "conversation.received": {
      async work(event) {
        const save = await converse(event);
        await hangAt("depois de mudar a agenda");
        return save;
      },
    },
  },
});
note({ ready: true });
