-- Table: Customer
CREATE TABLE Customer, 
    NO FALLBACK (
    Id         INTEGER           NOT NULL GENERATED ALWAYS AS IDENTITY (START WITH 1 INCREMENT BY 1),
    Name       VARCHAR(100)      NOT NULL,
    Created    TIMESTAMP(6),
    Amount     DECIMAL(12, 2)    
               CHECK (Amount > 0),
    PRIMARY KEY (Id)
)
;



-- Table: Orders
CREATE TABLE Orders, 
    NO FALLBACK (
    Id            INTEGER     NOT NULL,
    Note          CLOB(1M),
    CustomerId    INTEGER     NOT NULL,
    PRIMARY KEY (Id)
)
;



-- Index: IX_Name
CREATE INDEX IX_Name (Name) ON Customer
;
-- Table: Orders
ALTER TABLE Orders ADD CONSTRAINT RefCustomer1 
    FOREIGN KEY (CustomerId)
    REFERENCES Customer(Id)
;


