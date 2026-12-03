/*
 * Archos DataLabs
 * Model:    A.model
 * Platform: Microsoft Azure Synapse Analytics
 * Created:  W
 */

/* Table: Alpha */
CREATE TABLE Alpha(
    alpha_id    int               NOT NULL,
    a_char      char(10)          NULL,
    a_num       numeric(10, 2)    NOT NULL,
    a_ts        datetime2         NOT NULL,
    a_txt       varchar           NOT NULL,
    a_bit       bit               NULL,
    PRIMARY KEY NONCLUSTERED (alpha_id) NOT ENFORCED
)

go


IF OBJECT_ID('Alpha') IS NOT NULL
    PRINT 'Created table Alpha'
ELSE
    PRINT 'Could not create table Alpha'
go

/* Table: Beta */
CREATE TABLE Beta(
    beta_id        int    NOT NULL,
    beta_parent    int    NULL,
    alpha_id       int    NULL,
    alpha_alt      int    NULL,
    PRIMARY KEY NONCLUSTERED (beta_id) NOT ENFORCED
)

go


IF OBJECT_ID('Beta') IS NOT NULL
    PRINT 'Created table Beta'
ELSE
    PRINT 'Could not create table Beta'
go

/* Table: Gamma */
CREATE TABLE Gamma(
    gamma_id    int    NOT NULL,
    beta_id     int    NOT NULL,
    PRIMARY KEY NONCLUSTERED (gamma_id, beta_id) NOT ENFORCED
)

go


IF OBJECT_ID('Gamma') IS NOT NULL
    PRINT 'Created table Gamma'
ELSE
    PRINT 'Could not create table Gamma'
go

