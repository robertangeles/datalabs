/*
 * Archos DataLabs
 * Model:    Sample.model
 * Platform: Microsoft SQL Server 2019
 * Created:  W
 */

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

/* Index: IX_Name */
CREATE INDEX IX_Name ON Customer(Name)
go
IF EXISTS (SELECT * FROM sys.indexes WHERE object_id=OBJECT_ID('Customer') AND name='IX_Name')
    PRINT 'Created index Customer.IX_Name'
ELSE
    PRINT 'Could not create index Customer.IX_Name'
go

/* Table: Orders */
ALTER TABLE Orders ADD CONSTRAINT RefCustomer1 
    FOREIGN KEY (CustomerId)
    REFERENCES Customer(Id)
go


