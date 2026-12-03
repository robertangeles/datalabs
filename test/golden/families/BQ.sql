/* Table: Customer */
CREATE TABLE Customer(
    Id         INTEGER           NOT NULL,
    Name       STRING(100)       NOT NULL,
    Created    TIMESTAMP,
    Amount     NUMERIC(12, 2),
    PRIMARY KEY (Id) NOT ENFORCED
)
OPTIONS( 
    friendly_name = "Customer"
)
;

/* Table: Orders */
CREATE TABLE Orders(
    Id            INTEGER    NOT NULL,
    Note          STRING,
    CustomerId    INTEGER    NOT NULL,
    PRIMARY KEY (Id) NOT ENFORCED
)
OPTIONS( 
    friendly_name = "Orders"
)
;

/* Search Index: IX_Name */
CREATE SEARCH INDEX IX_Name 
ON Customer (Name)
;
/* Table: Orders */
ALTER TABLE Orders ADD 
    FOREIGN KEY (CustomerId)
    REFERENCES Customer(Id)  NOT ENFORCED
;


