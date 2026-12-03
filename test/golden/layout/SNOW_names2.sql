-- Table: Customer
CREATE TABLE Customer(
    Id         INTEGER IDENTITY(1,1),
    Name       VARCHAR(100)             NOT NULL,
    Created    TIMESTAMP,
    Amount     DECIMAL(12, 2)           
               CHECK (Amount > 0),
    CONSTRAINT PK1 PRIMARY KEY (Id) 
)
;



-- Table: Orders
CREATE TABLE Orders(
    Id            INTEGER     NOT NULL,
    Note          TEXT(18),
    CustomerId    INTEGER     NOT NULL,
    CONSTRAINT PK2 PRIMARY KEY (Id) 
)
;



-- Index: IX_Name
CREATE INDEX IX_Name ON Customer(Name)
;
-- Table: Orders
ALTER TABLE Orders ADD CONSTRAINT RefCustomer1 
    FOREIGN KEY (CustomerId)
    REFERENCES Customer(Id)
;


