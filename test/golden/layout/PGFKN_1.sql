-- Table: "A"
CREATE TABLE "A"(
    p1    integer    NOT NULL,
    CONSTRAINT "PK1" PRIMARY KEY (p1)
)
;



-- Table: "Child"
CREATE TABLE "Child"(
    c1     integer    NOT NULL,
    p1     integer    NOT NULL,
    p2     integer    NOT NULL,
    p3     integer    NOT NULL,
    p3b    integer    NOT NULL,
    p4     integer    NOT NULL,
    p5     integer    NOT NULL,
    p6     integer    NOT NULL,
    p7     integer    NOT NULL,
    p8     integer    NOT NULL,
    p9     integer    NOT NULL,
    p10    integer    NOT NULL,
    CONSTRAINT "PK11" PRIMARY KEY (c1)
)
;



-- Table: "Child2"
CREATE TABLE "Child2"(
    c2    integer    NOT NULL,
    p4    integer    NOT NULL,
    p1    integer    NOT NULL,
    p5    integer    NOT NULL,
    CONSTRAINT "PK12" PRIMARY KEY (c2)
)
;



-- Table: "Customer"
CREATE TABLE "Customer"(
    p5    integer    NOT NULL,
    CONSTRAINT "PK5" PRIMARY KEY (p5)
)
;



-- Table: "CustomerAccountTypes"
CREATE TABLE "CustomerAccountTypes"(
    p8    integer    NOT NULL,
    CONSTRAINT "PK8" PRIMARY KEY (p8)
)
;



-- Table: "Product"
CREATE TABLE "Product"(
    p4    integer    NOT NULL,
    CONSTRAINT "PK4" PRIMARY KEY (p4)
)
;



-- Table: "SalesInvoice"
CREATE TABLE "SalesInvoice"(
    p7    integer    NOT NULL,
    CONSTRAINT "PK7" PRIMARY KEY (p7)
)
;



-- Table: "ShipRegionNorth"
CREATE TABLE "ShipRegionNorth"(
    p9    integer    NOT NULL,
    CONSTRAINT "PK9" PRIMARY KEY (p9)
)
;



-- Table: "ShipRegionSouth"
CREATE TABLE "ShipRegionSouth"(
    p10    integer    NOT NULL,
    CONSTRAINT "PK10" PRIMARY KEY (p10)
)
;



-- Table: "Store"
CREATE TABLE "Store"(
    p3    integer    NOT NULL,
    CONSTRAINT "PK3" PRIMARY KEY (p3)
)
;



-- Table: "Tax"
CREATE TABLE "Tax"(
    p2    integer    NOT NULL,
    CONSTRAINT "PK2" PRIMARY KEY (p2)
)
;



-- Table: "Warehouse"
CREATE TABLE "Warehouse"(
    p6    integer    NOT NULL,
    CONSTRAINT "PK6" PRIMARY KEY (p6)
)
;



-- Table: "Child"
ALTER TABLE "Child" ADD CONSTRAINT "RefA1" 
    FOREIGN KEY (p1)
    REFERENCES "A"(p1)
;

ALTER TABLE "Child" ADD CONSTRAINT "RefTax2" 
    FOREIGN KEY (p2)
    REFERENCES "Tax"(p2)
;

ALTER TABLE "Child" ADD CONSTRAINT "RefStore3" 
    FOREIGN KEY (p3)
    REFERENCES "Store"(p3)
;

ALTER TABLE "Child" ADD CONSTRAINT "RefProduct4" 
    FOREIGN KEY (p4)
    REFERENCES "Product"(p4)
;

ALTER TABLE "Child" ADD CONSTRAINT "RefCustomer5" 
    FOREIGN KEY (p5)
    REFERENCES "Customer"(p5)
;

ALTER TABLE "Child" ADD CONSTRAINT "RefWarehouse6" 
    FOREIGN KEY (p6)
    REFERENCES "Warehouse"(p6)
;

ALTER TABLE "Child" ADD CONSTRAINT "RefSalesInvoice7" 
    FOREIGN KEY (p7)
    REFERENCES "SalesInvoice"(p7)
;

ALTER TABLE "Child" ADD CONSTRAINT "RefCustomerAccountTypes8" 
    FOREIGN KEY (p8)
    REFERENCES "CustomerAccountTypes"(p8)
;

ALTER TABLE "Child" ADD CONSTRAINT "RefShipRegionNorth9" 
    FOREIGN KEY (p9)
    REFERENCES "ShipRegionNorth"(p9)
;

ALTER TABLE "Child" ADD CONSTRAINT "RefShipRegionSouth10" 
    FOREIGN KEY (p10)
    REFERENCES "ShipRegionSouth"(p10)
;

ALTER TABLE "Child" ADD CONSTRAINT "RefStore11" 
    FOREIGN KEY (p3b)
    REFERENCES "Store"(p3)
;


-- Table: "Child2"
ALTER TABLE "Child2" ADD CONSTRAINT "RefProduct12" 
    FOREIGN KEY (p4)
    REFERENCES "Product"(p4)
;

ALTER TABLE "Child2" ADD CONSTRAINT "RefA13" 
    FOREIGN KEY (p1)
    REFERENCES "A"(p1)
;

ALTER TABLE "Child2" ADD CONSTRAINT "RefCustomer14" 
    FOREIGN KEY (p5)
    REFERENCES "Customer"(p5)
;


