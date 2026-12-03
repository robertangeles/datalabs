-- Table: Customer
CREATE TABLE Customer(
    id    INTEGER    NOT NULL,
    CONSTRAINT PK3 PRIMARY KEY (id)
)
;



-- Table: Kid
CREATE TABLE Kid(
    k     INTEGER    NOT NULL,
    f1    INTEGER    NOT NULL,
    f2    INTEGER    NOT NULL,
    f3    INTEGER    NOT NULL,
    f4    INTEGER    NOT NULL,
    f5    INTEGER    NOT NULL,
    f6    INTEGER    NOT NULL,
    f7    INTEGER    NOT NULL,
    f8    INTEGER    NOT NULL,
    CONSTRAINT PK9 PRIMARY KEY (k)
)
;



-- Table: Product
CREATE TABLE Product(
    id    INTEGER    NOT NULL,
    CONSTRAINT PK2 PRIMARY KEY (id)
)
;



-- Table: Region
CREATE TABLE Region(
    id    INTEGER    NOT NULL,
    CONSTRAINT PK6 PRIMARY KEY (id)
)
;



-- Table: Sales
CREATE TABLE Sales(
    id    INTEGER    NOT NULL,
    CONSTRAINT PK8 PRIMARY KEY (id)
)
;



-- Table: Store
CREATE TABLE Store(
    id    INTEGER    NOT NULL,
    CONSTRAINT PK1 PRIMARY KEY (id)
)
;



-- Table: Supplier
CREATE TABLE Supplier(
    id    INTEGER    NOT NULL,
    CONSTRAINT PK7 PRIMARY KEY (id)
)
;



-- Table: Tax
CREATE TABLE Tax(
    id    INTEGER    NOT NULL,
    CONSTRAINT PK4 PRIMARY KEY (id)
)
;



-- Table: Warehouse
CREATE TABLE Warehouse(
    id    INTEGER    NOT NULL,
    CONSTRAINT PK5 PRIMARY KEY (id)
)
;



-- Index: PK3
CREATE UNIQUE INDEX PK3 ON Customer(id)
;
-- Index: PK9
CREATE UNIQUE INDEX PK9 ON Kid(k)
;
-- Index: PK2
CREATE UNIQUE INDEX PK2 ON Product(id)
;
-- Index: PK6
CREATE UNIQUE INDEX PK6 ON Region(id)
;
-- Index: PK8
CREATE UNIQUE INDEX PK8 ON Sales(id)
;
-- Index: PK1
CREATE UNIQUE INDEX PK1 ON Store(id)
;
-- Index: PK7
CREATE UNIQUE INDEX PK7 ON Supplier(id)
;
-- Index: PK4
CREATE UNIQUE INDEX PK4 ON Tax(id)
;
-- Index: PK5
CREATE UNIQUE INDEX PK5 ON Warehouse(id)
;
-- Table: Kid
ALTER TABLE Kid ADD 
    FOREIGN KEY RefStor1 (f1)
    REFERENCES Store(id)  ENFORCED
;

ALTER TABLE Kid ADD 
    FOREIGN KEY RefCust3 (f3)
    REFERENCES Customer(id)  ENFORCED
;

ALTER TABLE Kid ADD 
    FOREIGN KEY RefSale8 (f8)
    REFERENCES Sales(id)  ENFORCED
;

ALTER TABLE Kid ADD 
    FOREIGN KEY ab (f4)
    REFERENCES Tax(id)  ENFORCED
;

ALTER TABLE Kid ADD 
    FOREIGN KEY AVeryLongFkName (f5)
    REFERENCES Warehouse(id)  ENFORCED
;

ALTER TABLE Kid ADD 
    FOREIGN KEY lowerfk (f7)
    REFERENCES Supplier(id)  ENFORCED
;

ALTER TABLE Kid ADD 
    FOREIGN KEY "my fk" (f6)
    REFERENCES Region(id)  ENFORCED
;

ALTER TABLE Kid ADD 
    FOREIGN KEY MyFkName (f2)
    REFERENCES Product(id)  ENFORCED
;


