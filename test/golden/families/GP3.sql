-- Table: "Customer"
CREATE TABLE "Customer"(
    "Id"       int4              NOT NULL,
    "Name"     varchar(100)      NOT NULL,
    "Created"  timestamp,
    "Amount"   decimal(12, 2)    
               CHECK ("Amount" > 0),
    PRIMARY KEY ("Id")
)
;



-- Table: "Orders"
CREATE TABLE "Orders"(
    "Id"          int4    NOT NULL,
    "Note"        text,
    "CustomerId"  int4    NOT NULL,
    PRIMARY KEY ("Id")
)
;



-- Index: "IX_Name"
CREATE INDEX "IX_Name" ON "Customer"("Name")
;
-- Table: "Orders"
ALTER TABLE "Orders" ADD CONSTRAINT "RefCustomer1" 
    FOREIGN KEY ("CustomerId")
    REFERENCES "Customer"("Id")
;


