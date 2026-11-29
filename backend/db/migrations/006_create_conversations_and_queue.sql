-- Formål: tabeller til samtaler, beskeder, notifikationskøen (notifications),
-- AI-log (ai_actions) og betroede kontaktoplysninger (trusted_contacts).
--
-- Arkitektur: Webhooks gemmer indgående beskeder i conversations + messages og
-- svarer hurtigt (200 OK). Den separate proces worker.js læser ubehandlede
-- beskeder, kalder Mistral AI, logger udfaldet i ai_actions og lægger svaret
-- i køen (notifications), som workeren sender ud via Twilio/Mailgun.

CREATE TABLE conversations (
  id         bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id    bigint REFERENCES users(id) ON DELETE SET NULL,
  channel    text NOT NULL CHECK (channel IN ('sms', 'email')),
  contact    text NOT NULL CHECK (char_length(contact) BETWEEN 3 AND 254),
  status     text NOT NULL DEFAULT 'ai' CHECK (status IN ('ai', 'waiting', 'human', 'closed')),
  summary    text NOT NULL DEFAULT '' CHECK (char_length(summary) <= 500),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX idx_conversations_channel_contact ON conversations (channel, contact);
CREATE INDEX idx_conversations_status ON conversations (status);

CREATE TABLE messages (
  id              bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  conversation_id bigint NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  channel         text NOT NULL CHECK (channel IN ('sms', 'email')),
  direction       text NOT NULL CHECK (direction IN ('inbound', 'outbound')),
  sender          text NOT NULL CHECK (sender IN ('guest', 'ai', 'staff')),
  text            text NOT NULL CHECK (char_length(text) BETWEEN 1 AND 4000),
  -- Twilio MessageSid eller Mailgun Message-Id. Bruges til idempotens og leveringsstatus.
  external_id     text,
  delivery_status text NOT NULL DEFAULT 'received'
                  CHECK (delivery_status IN ('received', 'queued', 'sent', 'delivered', 'failed')),
  created_at      timestamptz NOT NULL DEFAULT now(),
  -- Idempotens: samme (channel, external_id) kan aldrig gemmes to gange ved webhook-retries.
  UNIQUE (channel, external_id)
);

CREATE INDEX idx_messages_conversation_id ON messages (conversation_id, created_at);
CREATE INDEX idx_messages_external_id ON messages (external_id);

CREATE TABLE notifications (
  id              bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  booking_id      bigint REFERENCES bookings(id) ON DELETE SET NULL,
  conversation_id bigint REFERENCES conversations(id) ON DELETE SET NULL,
  message_id      bigint REFERENCES messages(id) ON DELETE SET NULL,
  channel         text NOT NULL CHECK (channel IN ('sms', 'email')),
  recipient       text NOT NULL CHECK (char_length(recipient) BETWEEN 3 AND 254),
  template        text NOT NULL CHECK (char_length(template) BETWEEN 1 AND 80),
  body            text NOT NULL CHECK (char_length(body) BETWEEN 1 AND 4000),
  status          text NOT NULL DEFAULT 'queued'
                  CHECK (status IN ('queued', 'processing', 'sent', 'delivered', 'failed')),
  provider_id     text,
  attempts        integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  last_error      text,
  created_at      timestamptz NOT NULL DEFAULT now(),
  sent_at         timestamptz
);

CREATE INDEX idx_notifications_status ON notifications (status, created_at);
CREATE INDEX idx_notifications_provider_id ON notifications (provider_id);

CREATE TABLE ai_actions (
  id              bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  conversation_id bigint NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  message_id      bigint NOT NULL UNIQUE REFERENCES messages(id) ON DELETE CASCADE,
  knowledge_ids   integer[] NOT NULL DEFAULT '{}',
  outcome         text NOT NULL CHECK (outcome IN ('answered', 'clarify', 'handover', 'propose_change')),
  ai_ms           integer NOT NULL DEFAULT 0 CHECK (ai_ms >= 0),
  total_ms        integer NOT NULL DEFAULT 0 CHECK (total_ms >= 0),
  correlation_id  text NOT NULL CHECK (char_length(correlation_id) BETWEEN 1 AND 64),
  created_at      timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX idx_ai_actions_conversation_id ON ai_actions (conversation_id);
CREATE INDEX idx_ai_actions_created_at ON ai_actions (created_at DESC);

CREATE TABLE trusted_contacts (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  booking_id  bigint NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
  channel     text NOT NULL CHECK (channel IN ('sms', 'email')),
  contact     text NOT NULL CHECK (char_length(contact) BETWEEN 3 AND 254),
  verified_at timestamptz,
  created_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (booking_id, channel, contact)
);

CREATE INDEX idx_trusted_contacts_lookup ON trusted_contacts (channel, contact);
