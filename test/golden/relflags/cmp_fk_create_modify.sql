-- Archos DataLabs schema update (sqlserver). Review before running.
BEGIN TRANSACTION;

-- Alter tables

ALTER TABLE Orders ADD CustomerId int NOT NULL;

-- Add foreign keys

ALTER TABLE Orders
    WITH NOCHECK
    ADD 
    FOREIGN KEY (CustomerId)
    REFERENCES Customer (Id);
COMMIT;
