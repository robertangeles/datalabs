-- Table: "Customer"
CREATE TABLE "Customer"(
    id    integer    NOT NULL,
    CONSTRAINT "PK3" PRIMARY KEY (id)
)
;



-- Table: "Kid"
CREATE TABLE "Kid"(
    k     integer    NOT NULL,
    f1    integer    NOT NULL,
    f2    integer    NOT NULL,
    f3    integer    NOT NULL,
    f4    integer    NOT NULL,
    f5    integer    NOT NULL,
    f6    integer    NOT NULL,
    f7    integer    NOT NULL,
    f8    integer    NOT NULL,
    CONSTRAINT "PK9" PRIMARY KEY (k)
)
;



-- Table: "Product"
CREATE TABLE "Product"(
    id    integer    NOT NULL,
    CONSTRAINT "PK2" PRIMARY KEY (id)
)
;



-- Table: "Region"
CREATE TABLE "Region"(
    id    integer    NOT NULL,
    CONSTRAINT "PK6" PRIMARY KEY (id)
)
;



-- Table: "Sales"
CREATE TABLE "Sales"(
    id    integer    NOT NULL,
    CONSTRAINT "PK8" PRIMARY KEY (id)
)
;



-- Table: "Store"
CREATE TABLE "Store"(
    id    integer    NOT NULL,
    CONSTRAINT "PK1" PRIMARY KEY (id)
)
;



-- Table: "Supplier"
CREATE TABLE "Supplier"(
    id    integer    NOT NULL,
    CONSTRAINT "PK7" PRIMARY KEY (id)
)
;



-- Table: "Tax"
CREATE TABLE "Tax"(
    id    integer    NOT NULL,
    CONSTRAINT "PK4" PRIMARY KEY (id)
)
;



-- Table: "Warehouse"
CREATE TABLE "Warehouse"(
    id    integer    NOT NULL,
    CONSTRAINT "PK5" PRIMARY KEY (id)
)
;



-- Table: "Kid"
ALTER TABLE "Kid" ADD CONSTRAINT "RefStore1" 
    FOREIGN KEY (f1)
    REFERENCES "Store"(id)
;

ALTER TABLE "Kid" ADD CONSTRAINT "RefCustomer3" 
    FOREIGN KEY (f3)
    REFERENCES "Customer"(id)
;

ALTER TABLE "Kid" ADD CONSTRAINT "RefSales8" 
    FOREIGN KEY (f8)
    REFERENCES "Sales"(id)
;

ALTER TABLE "Kid" ADD CONSTRAINT ab 
    FOREIGN KEY (f4)
    REFERENCES "Tax"(id)
;

ALTER TABLE "Kid" ADD CONSTRAINT "AVeryLongFkName" 
    FOREIGN KEY (f5)
    REFERENCES "Warehouse"(id)
;

ALTER TABLE "Kid" ADD CONSTRAINT lowerfk 
    FOREIGN KEY (f7)
    REFERENCES "Supplier"(id)
;

ALTER TABLE "Kid" ADD CONSTRAINT "my fk" 
    FOREIGN KEY (f6)
    REFERENCES "Region"(id)
;

ALTER TABLE "Kid" ADD CONSTRAINT "MyFkName" 
    FOREIGN KEY (f2)
    REFERENCES "Product"(id)
;


