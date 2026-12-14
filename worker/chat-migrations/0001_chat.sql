CREATE TABLE IF NOT EXISTS conversations (
  id INTEGER PRIMARY KEY,
  a TEXT NOT NULL,
  b TEXT NOT NULL,
  last_id INTEGER,
  UNIQUE(a,b)
);
CREATE INDEX IF NOT EXISTS conversations_b ON conversations(b);

CREATE TABLE IF NOT EXISTS messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  thread INTEGER NOT NULL REFERENCES conversations(id),
  sender TEXT NOT NULL,
  nonce TEXT NOT NULL,
  body TEXT NOT NULL,
  sent INTEGER NOT NULL,
  UNIQUE(sender,nonce)
);
CREATE INDEX IF NOT EXISTS messages_history ON messages(thread,id);

CREATE TABLE IF NOT EXISTS conversation_reads (
  thread INTEGER NOT NULL REFERENCES conversations(id),
  uid TEXT NOT NULL,
  last_read INTEGER NOT NULL,
  PRIMARY KEY(thread,uid)
);

CREATE TABLE IF NOT EXISTS chat_blocks (
  owner TEXT NOT NULL,
  peer TEXT NOT NULL,
  PRIMARY KEY(owner,peer)
);
