-- Table: Customer
CREATE TABLE Customer(
    Id         INTEGER GENERATED ALWAYS AS IDENTITY (START WITH 1, INCREMENT BY 1, NO CACHE),
    Name       VARCHAR(100)                                                                     NOT NULL,
    Created    TIMESTAMP(6),
    Amount     DECIMAL(12, 2)                                                                   
               CONSTRAINT ckAmount CHECK (Amount > 0),
    PRIMARY KEY (Id)
)
;



-- Table: Orders
CREATE TABLE Orders(
    Id            INTEGER     NOT NULL,
    Note          CLOB(1M),
    CustomerId    INTEGER     NOT NULL,
    PRIMARY KEY (Id)
)
;



-- Index: IX_Name
CREATE INDEX IX_Name ON Customer(Name)
;
-- Table: Orders
ALTER TABLE Orders ADD 
    FOREIGN KEY (CustomerId)
    REFERENCES Customer(Id)
;


