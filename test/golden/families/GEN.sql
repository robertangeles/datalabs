-- Table: Customer
CREATE TABLE Customer(
    Id         INTEGER           NOT NULL,
    Name       VARCHAR(100)      NOT NULL,
    Created    TIMESTAMP,
    Amount     DECIMAL(12, 2),
    PRIMARY KEY (Id)
)
;



-- Table: Orders
CREATE TABLE Orders(
    Id            INTEGER     NOT NULL,
    Note          CHAR(10),
    CustomerId    INTEGER     NOT NULL,
    PRIMARY KEY (Id)
)
;



-- Index: IX_Name
CREATE INDEX IX_Name ON Customer(Name)
;
