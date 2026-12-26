-- Insistir com a mesma mensagem conta uma vez por dia no teto (Fase 5, decisão 68): sem isto, uma
-- hora com o provedor lento gastaria o dia inteiro em umas poucas mensagens.

ALTER TABLE outbox_events ADD COLUMN counted_on date;
