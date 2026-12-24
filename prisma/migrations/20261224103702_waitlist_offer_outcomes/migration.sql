-- Lista de espera: separa a recusa do que não foi recusa. Motivos em docs/DECISIONS.md, item 38.

-- Disse "sim", mas outra pessoa marcou antes. Pode receber o mesmo horário de novo.
ALTER TYPE "waitlist_offer_status" ADD VALUE 'lost';

-- Nulo: o aviso não saiu, e a pessoa não chegou a saber da oferta.
ALTER TABLE "waitlist_offers" ADD COLUMN "notified_at" TIMESTAMPTZ(3);
