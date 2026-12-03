-- Archos DataLabs
-- Model:    A.model
-- Platform: Hive 0.12-0.13
-- Created:  W

-- Table: Beta
CREATE TABLE Beta(
    beta_id        INT    NOT NULL,
    beta_parent    INT,
    alpha_id       INT,
    alpha_alt      INT
)

;

-- Table: shop.Alpha
CREATE TABLE shop.Alpha(
    alpha_id    INT          NOT NULL,
    a_char      CHAR(10),
    a_num       DECIMAL      NOT NULL,
    a_ts        TIMESTAMP    NOT NULL,
    a_txt       STRING       NOT NULL,
    a_bit       BOOLEAN
)

;

-- Table: shop.Gamma
CREATE TABLE shop.Gamma(
    gamma_id    INT    NOT NULL,
    beta_id     INT    NOT NULL
)

;

-- Index: PK2
CREATE INDEX PK2 ON TABLE Beta(beta_id) AS 'COMPACT' WITH DEFERRED REBUILD
;
-- Index: PK1
CREATE INDEX PK1 ON TABLE shop.Alpha(alpha_id) AS 'COMPACT' WITH DEFERRED REBUILD
;
-- Index: PK3
CREATE INDEX PK3 ON TABLE shop.Gamma(gamma_id, beta_id) AS 'COMPACT' WITH DEFERRED REBUILD
;
