CREATE TABLE courses (
  code text PRIMARY KEY CHECK (code ~ '^[a-z][a-z0-9-]{0,30}$'),
  label text NOT NULL CHECK (length(trim(label)) BETWEEN 1 AND 80),
  restrict_cases boolean NOT NULL,
  enabled boolean NOT NULL DEFAULT false,
  version int NOT NULL DEFAULT 1,
  CHECK (code <> 'cle' OR NOT restrict_cases),
  CHECK (code <> 'cp' OR restrict_cases)
);
INSERT INTO courses (code,label,restrict_cases,enabled) VALUES
  ('cle','Community Legal Education',false,true),
  ('cp','Civil Procedure',true,true);
