/* Table: Customer */
CREATE TABLE Customer(
    Id         int IDENTITY(1,1),
    Name       varchar(100)         NOT NULL,
    Created    timestamp            NULL,
    Amount     decimal(12, 2)       NULL
               CONSTRAINT ckAmount CHECK (Amount > 0),
    CONSTRAINT PK1 PRIMARY KEY NONCLUSTERED (Id)
)

go


IF OBJECT_ID('Customer') IS NOT NULL
    PRINT 'Created table Customer'
ELSE
    PRINT 'Could not create table Customer'
go

/* Table: Orders */
CREATE TABLE Orders(
    Id            int     NOT NULL,
    Note          text    NULL,
    CustomerId    int     NOT NULL,
    CONSTRAINT PK2 PRIMARY KEY NONCLUSTERED (Id)
)

go


IF OBJECT_ID('Orders') IS NOT NULL
    PRINT 'Created table Orders'
ELSE
    PRINT 'Could not create table Orders'
go

/* Table: PhysTbl */
CREATE TABLE PhysTbl(
    pc1    char(10)    NULL
)

go


IF OBJECT_ID('PhysTbl') IS NOT NULL
    PRINT 'Created table PhysTbl'
ELSE
    PRINT 'Could not create table PhysTbl'
go

/* Table: Orders */
ALTER TABLE Orders ADD CONSTRAINT RefCustomer1 
    FOREIGN KEY (CustomerId)
    REFERENCES Customer(Id)
go


