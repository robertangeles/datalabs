/* Table: Child */
CREATE TABLE Child(
    ChildId     int    NOT NULL,
    ParentId    int    NOT NULL,
    CONSTRAINT PK2 PRIMARY KEY NONCLUSTERED (ChildId)
)

go


IF OBJECT_ID('Child') IS NOT NULL
    PRINT 'Created table Child'
ELSE
    PRINT 'Could not create table Child'
go

/* Table: LenTest */
CREATE TABLE LenTest(
    LenId     int               NOT NULL,
    c_len     char(5)           NULL,
    c_ed      char(10)          NULL,
    c_0       char(18)          NULL,
    v_len     varchar(30)       NULL,
    v_ed      varchar(10)       NULL,
    v_0       varchar(18)       NULL,
    t_text    text              NULL,
    p_pic     image             NULL,
    d_len     decimal(12, 2)    NULL,
    d_ed      decimal(10, 0)    NULL,
    d_0       decimal(18, 0)    NULL,
    ts        timestamp         NULL,
    CONSTRAINT PK3 PRIMARY KEY NONCLUSTERED (LenId)
)

go


IF OBJECT_ID('LenTest') IS NOT NULL
    PRINT 'Created table LenTest'
ELSE
    PRINT 'Could not create table LenTest'
go

/* Table: Parent */
CREATE TABLE Parent(
    ParentId    int               NOT NULL,
    Code        varchar(10)       NOT NULL,
    Amt         decimal(10, 2)    NULL
                CHECK (Amt > 0),
    CONSTRAINT PK1 PRIMARY KEY NONCLUSTERED (ParentId)
)

go


IF OBJECT_ID('Parent') IS NOT NULL
    PRINT 'Created table Parent'
ELSE
    PRINT 'Could not create table Parent'
go

/* Index: AK_Code */
CREATE UNIQUE INDEX AK_Code ON Parent(Code)
go
IF EXISTS (SELECT * FROM sys.indexes WHERE object_id=OBJECT_ID('Parent') AND name='AK_Code')
    PRINT 'Created index Parent.AK_Code'
ELSE
    PRINT 'Could not create index Parent.AK_Code'
go

/* Table: Child */
ALTER TABLE Child ADD CONSTRAINT RefParent1 
    FOREIGN KEY (ParentId)
    REFERENCES Parent(ParentId)
go


