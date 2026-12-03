-- Archos DataLabs
-- Model:    Sample.model
-- Platform: PostgreSQL 13.x-16.x
-- Created:  W

-- Table: "Customer"
CREATE TABLE "Customer"(
    "Id"       integer GENERATED ALWAYS AS IDENTITY (START WITH 1 INCREMENT BY 1),
    "Name"     varchar(100)                                                          NOT NULL,
    "Created"  timestamp(6),
    "Amount"   decimal(12, 2)                                                        
               CHECK ("Amount" > 0),
    CONSTRAINT "PK1" PRIMARY KEY ("Id")
)
;



-- Table: "Orders"
CREATE TABLE "Orders"(
    "Id"          integer    NOT NULL,
    "Note"        text,
    "CustomerId"  integer    NOT NULL,
    CONSTRAINT "PK2" PRIMARY KEY ("Id")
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


