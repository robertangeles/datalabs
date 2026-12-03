-- Table: Child
CREATE TABLE Child(
    ChildId     INTEGER    NOT NULL,
    ParentId    INTEGER    NOT NULL,
    CONSTRAINT PK2 PRIMARY KEY (ChildId)
)
;



-- Table: LenTest
CREATE TABLE LenTest(
    LenId     INTEGER           NOT NULL,
    c_len     CHAR(5),
    c_ed      CHAR(10),
    c_0       CHAR(18),
    v_len     VARCHAR(30),
    v_ed      VARCHAR(10),
    v_0       VARCHAR(18),
    t_text    CLOB(1M),
    p_pic     BLOB(1M),
    d_len     DECIMAL(12, 2),
    d_ed      DECIMAL(10, 0),
    d_0       DECIMAL(18, 0),
    ts        TIMESTAMP(6),
    CONSTRAINT PK3 PRIMARY KEY (LenId)
)
;



-- Table: Parent
CREATE TABLE Parent(
    ParentId    INTEGER           NOT NULL,
    Code        VARCHAR(10)       NOT NULL,
    Amt         DECIMAL(10, 2)    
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


