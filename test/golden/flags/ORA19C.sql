-- Table: Customer
CREATE TABLE Customer(
    Id         NUMBER(38, 0) GENERATED ALWAYS AS IDENTITY (START WITH 1 INCREMENT BY 1 NOCYCLE),
    Name       VARCHAR2(100)                                                                       NOT NULL,
    Created    TIMESTAMP(6),
    Amount     NUMBER(12, 2)                                                                       
               CONSTRAINT ckAmount CHECK (Amount > 0),
    CONSTRAINT PK1 PRIMARY KEY (Id)
)
;



-- Table: Orders
CREATE TABLE Orders(
    Id            NUMBER(38, 0)    NOT NULL,
    Note          CLOB,
    CustomerId    NUMBER(38, 0)    NOT NULL,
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


