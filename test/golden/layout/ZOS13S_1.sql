-- Table: Customer
CREATE TABLE Customer(
    Id         INTEGER GENERATED ALWAYS AS IDENTITY (START 
WITH 1, INCREMENT BY 1, NO CACHE, NO CYCLE),
    Name       VARCHAR(100)                                                                                NOT NULL,
    Created    TIMESTAMP(6),
    Amount     DECIMAL(12, 2)                                                                              
               CONSTRAINT ckAmount CHECK (Amount > 0),
    CONSTRAINT PK1 PRIMARY KEY (Id)
)
;



-- Table: Orders
CREATE TABLE Orders(
    Id            INTEGER     NOT NULL,
    Note          CLOB(1M),
    CustomerId    INTEGER     NOT NULL,
    CONSTRAINT PK2 PRIMARY KEY (Id)
)
;



-- Index: PK1
CREATE UNIQUE INDEX PK1 ON Customer(Id)
;
-- Index: IX_Name
CREATE INDEX IX_Name ON Customer(Name)
;
-- Index: PK2
CREATE UNIQUE INDEX PK2 ON Orders(Id)
;
-- Table: Orders
ALTER TABLE Orders ADD 
    FOREIGN KEY RefCust1 (CustomerId)
    REFERENCES Customer(Id)  ENFORCED
;


