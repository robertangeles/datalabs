/*
 * Archos DataLabs
 * Model:    A.model
 * Platform: Google BigQuery
 * Created:  W
 */

/* Table: Beta */
CREATE TABLE Beta(
    beta_id        INTEGER    NOT NULL,
    beta_parent    INTEGER,
    alpha_id       INTEGER,
    alpha_alt      INTEGER,
    PRIMARY KEY (beta_id) NOT ENFORCED
)
OPTIONS( 
    friendly_name = "Beta"
)
;

/* Table: shop.Alpha */
CREATE TABLE shop.Alpha(
    alpha_id    INTEGER              NOT NULL,
    a_char      STRING(10),
    a_num       BIGNUMERIC(10, 2)    NOT NULL,
    a_ts        TIMESTAMP            NOT NULL,
    a_txt       STRING               NOT NULL,
    a_bit       BOOL,
    PRIMARY KEY (alpha_id) NOT ENFORCED
)
OPTIONS( 
    friendly_name = "Alpha"
)
;

/* Table: shop.Gamma */
CREATE TABLE shop.Gamma(
    gamma_id    INTEGER    NOT NULL,
    beta_id     INTEGER    NOT NULL,
    PRIMARY KEY (gamma_id, beta_id) NOT ENFORCED
)
OPTIONS( 
    friendly_name = "Gamma"
)
;

/* Table: Beta */
ALTER TABLE Beta ADD 
    FOREIGN KEY (alpha_id)
    REFERENCES shop.Alpha(alpha_id)  NOT ENFORCED
;

ALTER TABLE Beta ADD 
    FOREIGN KEY (alpha_alt)
    REFERENCES shop.Alpha(alpha_id)  NOT ENFORCED
;

ALTER TABLE Beta ADD 
    FOREIGN KEY (beta_parent)
    REFERENCES Beta(beta_id)  NOT ENFORCED
;


/* Table: shop.Gamma */
ALTER TABLE shop.Gamma ADD 
    FOREIGN KEY (beta_id)
    REFERENCES Beta(beta_id)  NOT ENFORCED
;


