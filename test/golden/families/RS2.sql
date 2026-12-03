-- Table: "Customer"
CREATE TABLE "Customer"(
    "Id"       integer IDENTITY(1,1)    NOT NULL,
    "Name"     varchar(100)             NOT NULL,
    "Created"  timestamp,
    "Amount"   decimal(12, 2),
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



-- Table: "Orders"
ALTER TABLE "Orders" ADD CONSTRAINT "RefCustomer1" 
    FOREIGN KEY ("CustomerId")
    REFERENCES "Customer"("Id")
;


