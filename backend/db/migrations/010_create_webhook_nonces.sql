-- Formål: tabellen webhook_nonces til at stoppe genafspilningsangreb (replay attacks)
-- på Mailguns indgående e-mail-webhooks (læringsmål d).
-- Mailgun sender et unikt token og timestamp med hver webhook. Hvis et token
-- allerede står i denne tabel, afvises requesten med 403.

CREATE TABLE IF NOT EXISTS webhook_nonces (
  token       text PRIMARY KEY CHECK (char_length(token) BETWEEN 1 AND 200),
  received_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_webhook_nonces_received_at ON webhook_nonces (received_at);
