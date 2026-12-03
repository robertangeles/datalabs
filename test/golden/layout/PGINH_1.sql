-- Table: "Customer"
CREATE TABLE "Customer"(
    "Id"    integer GENERATED ALWAYS AS IDENTITY (START WITH 1 INCREMENT BY 1),
    "Name"  varchar(100)                                                          NOT NULL,
    CONSTRAINT "PK1" PRIMARY KEY ("Id")
)
;



-- Table: "Vip2"
CREATE TABLE "Vip2"(
    "Id"  integer    NOT NULL,
    CONSTRAINT "PK6" PRIMARY KEY ("Id")
)
;



-- Table: "Vip2"
ALTER TABLE "Vip2" ADD CONSTRAINT "RefCustomer5" 
    FOREIGN KEY ("Id")
    REFERENCES "Customer"("Id")
;


