-- Quem cita uma mensagem ao responder diz a qual pergunta o "sim" se refere.
ALTER TABLE messages ADD COLUMN quoted_external_id text;
