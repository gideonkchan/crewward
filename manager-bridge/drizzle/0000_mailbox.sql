CREATE TABLE mailbox (
  slot INTEGER PRIMARY KEY CHECK (slot = 1),
  owner TEXT NOT NULL,
  receipt TEXT NOT NULL UNIQUE,
  question TEXT NOT NULL,
  asked_at TEXT NOT NULL,
  answer TEXT,
  answered_at TEXT
);
