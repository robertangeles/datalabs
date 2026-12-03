-- Table: Customer
CREATE TABLE Customer(
    Id         integer IDENTITY,
    Name       varchar(100)        NOT NULL,
    Created    timestamp,
    Amount     decimal(12, 2)      
               CONSTRAINT ckAmount CHECK (Amount > 0),
    PRIMARY KEY (Id)
)
go



-- Table: Orders
CREATE TABLE Orders(
    Id            integer         NOT NULL,
    Note          long varchar,
    CustomerId    integer         NOT NULL,
    PRIMARY KEY (Id)
)
go



-- Index: IX_Name
CREATE INDEX IX_Name ON Customer(Name)
go
-- Table: Orders
ALTER TABLE Orders ADD 
    FOREIGN KEY (CustomerId)
    REFERENCES Customer(Id)
go


