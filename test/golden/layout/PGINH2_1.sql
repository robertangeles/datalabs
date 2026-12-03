-- Table: "Customer"
CREATE TABLE "Customer"(
    "Id"    integer GENERATED ALWAYS AS IDENTITY (START WITH 1 INCREMENT BY 1),
    "Name"  varchar(100)                                                          NOT NULL,
    CONSTRAINT "PK1" PRIMARY KEY ("Id")
)
;



-- Table: "Vip2"
CREATE TABLE "Vip2"(
    CONSTRAINT "PK6" PRIMARY KEY ("Id")
) INHERITS ("Customer") 
;
