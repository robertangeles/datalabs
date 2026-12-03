-- Table: A
CREATE TABLE A(
    p1    INTEGER    NOT NULL,
    CONSTRAINT PK1 PRIMARY KEY (p1)
)
;



-- Table: Child
CREATE TABLE Child(
    c1     INTEGER    NOT NULL,
    p1     INTEGER    NOT NULL,
    p2     INTEGER    NOT NULL,
    p3     INTEGER    NOT NULL,
    p3b    INTEGER    NOT NULL,
    p4     INTEGER    NOT NULL,
    p5     INTEGER    NOT NULL,
    p6     INTEGER    NOT NULL,
    p7     INTEGER    NOT NULL,
    p8     INTEGER    NOT NULL,
    p9     INTEGER    NOT NULL,
    p10    INTEGER    NOT NULL,
    CONSTRAINT PK11 PRIMARY KEY (c1)
)
;



-- Table: Child2
CREATE TABLE Child2(
    c2    INTEGER    NOT NULL,
    p4    INTEGER    NOT NULL,
    p1    INTEGER    NOT NULL,
    p5    INTEGER    NOT NULL,
    CONSTRAINT PK12 PRIMARY KEY (c2)
)
;



-- Table: Customer
CREATE TABLE Customer(
    p5    INTEGER    NOT NULL,
    CONSTRAINT PK5 PRIMARY KEY (p5)
)
;



-- Table: CustomerAccountTypes
CREATE TABLE CustomerAccountTypes(
    p8    INTEGER    NOT NULL,
    CONSTRAINT PK8 PRIMARY KEY (p8)
)
;



-- Table: Product
CREATE TABLE Product(
    p4    INTEGER    NOT NULL,
    CONSTRAINT PK4 PRIMARY KEY (p4)
)
;



-- Table: SalesInvoice
CREATE TABLE SalesInvoice(
    p7    INTEGER    NOT NULL,
    CONSTRAINT PK7 PRIMARY KEY (p7)
)
;



-- Table: ShipRegionNorth
CREATE TABLE ShipRegionNorth(
    p9    INTEGER    NOT NULL,
    CONSTRAINT PK9 PRIMARY KEY (p9)
)
;



-- Table: ShipRegionSouth
CREATE TABLE ShipRegionSouth(
    p10    INTEGER    NOT NULL,
    CONSTRAINT PK10 PRIMARY KEY (p10)
)
;



-- Table: Store
CREATE TABLE Store(
    p3    INTEGER    NOT NULL,
    CONSTRAINT PK3 PRIMARY KEY (p3)
)
;



-- Table: Tax
CREATE TABLE Tax(
    p2    INTEGER    NOT NULL,
    CONSTRAINT PK2 PRIMARY KEY (p2)
)
;



-- Table: Warehouse
CREATE TABLE Warehouse(
    p6    INTEGER    NOT NULL,
    CONSTRAINT PK6 PRIMARY KEY (p6)
)
;



-- Index: PK1
CREATE UNIQUE INDEX PK1 ON A(p1)
;
-- Index: PK11
CREATE UNIQUE INDEX PK11 ON Child(c1)
;
-- Index: PK12
CREATE UNIQUE INDEX PK12 ON Child2(c2)
;
-- Index: PK5
CREATE UNIQUE INDEX PK5 ON Customer(p5)
;
-- Index: PK8
CREATE UNIQUE INDEX PK8 ON CustomerAccountTypes(p8)
;
-- Index: PK4
CREATE UNIQUE INDEX PK4 ON Product(p4)
;
-- Index: PK7
CREATE UNIQUE INDEX PK7 ON SalesInvoice(p7)
;
-- Index: PK9
CREATE UNIQUE INDEX PK9 ON ShipRegionNorth(p9)
;
-- Index: PK10
CREATE UNIQUE INDEX PK10 ON ShipRegionSouth(p10)
;
-- Index: PK3
CREATE UNIQUE INDEX PK3 ON Store(p3)
;
-- Index: PK2
CREATE UNIQUE INDEX PK2 ON Tax(p2)
;
-- Index: PK6
CREATE UNIQUE INDEX PK6 ON Warehouse(p6)
;
-- Table: Child
ALTER TABLE Child ADD 
    FOREIGN KEY RefA1 (p1)
    REFERENCES A(p1)  ENFORCED
;

ALTER TABLE Child ADD 
    FOREIGN KEY RefTax2 (p2)
    REFERENCES Tax(p2)  ENFORCED
;

ALTER TABLE Child ADD 
    FOREIGN KEY RefStor3 (p3)
    REFERENCES Store(p3)  ENFORCED
;

ALTER TABLE Child ADD 
    FOREIGN KEY RefProd4 (p4)
    REFERENCES Product(p4)  ENFORCED
;

ALTER TABLE Child ADD 
    FOREIGN KEY RefCust5 (p5)
    REFERENCES Customer(p5)  ENFORCED
;

ALTER TABLE Child ADD 
    FOREIGN KEY RefWare6 (p6)
    REFERENCES Warehouse(p6)  ENFORCED
;

ALTER TABLE Child ADD 
    FOREIGN KEY RefSale7 (p7)
    REFERENCES SalesInvoice(p7)  ENFORCED
;

ALTER TABLE Child ADD 
    FOREIGN KEY RefCust8 (p8)
    REFERENCES CustomerAccountTypes(p8)  ENFORCED
;

ALTER TABLE Child ADD 
    FOREIGN KEY RefShip9 (p9)
    REFERENCES ShipRegionNorth(p9)  ENFORCED
;

ALTER TABLE Child ADD 
    FOREIGN KEY RefShi10 (p10)
    REFERENCES ShipRegionSouth(p10)  ENFORCED
;

ALTER TABLE Child ADD 
    FOREIGN KEY RefSto11 (p3b)
    REFERENCES Store(p3)  ENFORCED
;


-- Table: Child2
ALTER TABLE Child2 ADD 
    FOREIGN KEY RefPro12 (p4)
    REFERENCES Product(p4)  ENFORCED
;

ALTER TABLE Child2 ADD 
    FOREIGN KEY RefA13 (p1)
    REFERENCES A(p1)  ENFORCED
;

ALTER TABLE Child2 ADD 
    FOREIGN KEY RefCus14 (p5)
    REFERENCES Customer(p5)  ENFORCED
;


