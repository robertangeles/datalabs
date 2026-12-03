/*
 * Archos DataLabs
 * Model:    A.model
 * Platform: Databricks
 * Created:  W
 */

/* Table: Beta */
CREATE TABLE Beta
(
    beta_id        int      NOT NULL,
    beta_parent    int,
    alpha_id       int,
    alpha_alt      int,
    CONSTRAINT PK2 PRIMARY KEY (beta_id) 
)
;

/* Table: shop.Alpha */
CREATE TABLE shop.Alpha
(
    alpha_id    int                 NOT NULL,
    a_char      string,
    a_num       decimal(10, 2)      NOT NULL,
    a_ts        timestamp           NOT NULL,
    a_txt       string              NOT NULL,
    a_bit       boolean,
    CONSTRAINT PK1 PRIMARY KEY (alpha_id) 
)
;

/* Table: shop.Gamma */
CREATE TABLE shop.Gamma
(
    gamma_id    int      NOT NULL,
    beta_id     int      NOT NULL,
    CONSTRAINT PK3 PRIMARY KEY (gamma_id, beta_id) 
)
;

/* Table: Beta */
ALTER TABLE Beta ADD CONSTRAINT RefAlpha1 
    FOREIGN KEY (alpha_id)
    REFERENCES shop.Alpha
;

ALTER TABLE Beta ADD CONSTRAINT RefAlpha2 
    FOREIGN KEY (alpha_alt)
    REFERENCES shop.Alpha
;

ALTER TABLE Beta ADD CONSTRAINT RefBeta3 
    FOREIGN KEY (beta_parent)
    REFERENCES Beta
;


/* Table: shop.Gamma */
ALTER TABLE shop.Gamma ADD CONSTRAINT RefBeta4 
    FOREIGN KEY (beta_id)
    REFERENCES Beta
;


