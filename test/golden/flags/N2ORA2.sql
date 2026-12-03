-- Table: Child
CREATE TABLE Child(
    ChildId     NUMBER(38, 0)    NOT NULL,
    ParentId    NUMBER(38, 0)    NOT NULL,
    CONSTRAINT PK2 PRIMARY KEY (ChildId)
)
;



-- Table: LenTest
CREATE TABLE LenTest(
    LenId     NUMBER(38, 0)    NOT NULL,
    c_len     CHAR(5),
    c_ed      CHAR(10),
    c_0       CHAR(18),
    v_len     VARCHAR2(30),
    v_ed      VARCHAR2(10),
    v_0       VARCHAR2(18),
    t_text    CLOB,
    p_pic     BLOB,
    d_len     NUMBER(12, 2),
    d_ed      NUMBER(10, 0),
    d_0       NUMBER(18, 0),
    ts        TIMESTAMP(6),
    CONSTRAINT PK3 PRIMARY KEY (LenId)
)
;



-- Table: Parent
CREATE TABLE Parent(
    ParentId    NUMBER(38, 0)    NOT NULL,
    Code        VARCHAR2(10)     NOT NULL,
    Amt         NUMBER(10, 2)    
                CHECK (Amt > 0),
    CONSTRAINT PK1 PRIMARY KEY (ParentId)
)
;



-- Index: AK_Code
CREATE UNIQUE INDEX AK_Code ON Parent(Code)
;
-- Table: Child
ALTER TABLE Child ADD CONSTRAINT RefParent1 
    FOREIGN KEY (ParentId)
    REFERENCES Parent(ParentId)
;


