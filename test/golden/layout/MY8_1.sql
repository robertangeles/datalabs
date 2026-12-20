-- Archos DataLabs
-- Model:    Sample.model
-- Platform: MySQL 8.x
-- Created:  W

-- Table: Customer
CREATE TABLE Customer(
    Id         INT AUTO_INCREMENT,
    Name       VARCHAR(100)          NOT NULL,
    Created    DATETIME(6),
    Amount     DECIMAL(12, 2)        
               CHECK (Amount > 0),
    PRIMARY KEY (Id)
)ENGINE=INNODB
;



-- Table: Orders
CREATE TABLE Orders(
    Id            INT     NOT NULL,
    Note          TEXT,
    CustomerId    INT     NOT NULL,
    PRIMARY KEY (Id)
)ENGINE=INNODB
;



-- Index: IX_Name
CREATE INDEX IX_Name ON Customer(Name)
;
-- Table: Orders
ALTER TABLE Orders ADD 
    FOREIGN KEY (CustomerId)
    REFERENCES Customer(Id)
;


