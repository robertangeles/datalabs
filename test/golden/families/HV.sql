-- Table: Customer
CREATE TABLE Customer(
    Id         INT               NOT NULL,
    Name       VARCHAR(100)      NOT NULL,
    Created    TIMESTAMP,
    Amount     DECIMAL(12, 2)
)

;

-- Table: Orders
CREATE TABLE Orders(
    Id            INT       NOT NULL,
    Note          STRING,
    CustomerId    INT       NOT NULL
)

;

-- Index: PK1
CREATE INDEX PK1 ON TABLE Customer(Id) AS 'COMPACT' WITH DEFERRED REBUILD
;
-- Index: IX_Name
CREATE INDEX IX_Name ON TABLE Customer(Name) AS 'COMPACT' WITH DEFERRED REBUILD
;
-- Index: PK2
CREATE INDEX PK2 ON TABLE Orders(Id) AS 'COMPACT' WITH DEFERRED REBUILD
;
