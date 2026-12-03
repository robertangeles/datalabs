
-- Rebuild tables

CREATE TABLE "Orders"
(
    "Id"         integer  NOT NULL,
    "Note"       clob(1M),
    "CustomerId" integer  NOT NULL
)

;

-- Add constraints


ALTER TABLE "Orders"
    ADD CONSTRAINT PK2 PRIMARY KEY("Id")

;

-- Alter indexes


CREATE UNIQUE INDEX PK2
    ON "Orders"("Id")
    GBPCACHE CHANGED
    PADDED
    CLOSE YES

;

-- Add foreign keys


ALTER TABLE "Orders"
    ADD 
    FOREIGN KEY ("CustomerId")
    REFERENCES "Customer" ("Id")
     ENFORCED

;
