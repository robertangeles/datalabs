CREATE TABLE Customer (Id int NOT NULL PRIMARY KEY, Email varchar(100) NOT NULL, Nickname varchar(50) NULL, Birth date NULL, Balance decimal(12,2) NOT NULL, Active boolean NULL, CONSTRAINT ak1 UNIQUE (Email));
CREATE TABLE Orders (OrderId int NOT NULL, CustomerId int NOT NULL, Note varchar(200) NULL, PRIMARY KEY (OrderId), FOREIGN KEY (CustomerId) REFERENCES Customer(Id));
CREATE TABLE OrderLine (OrderId int NOT NULL, LineNo int NOT NULL, Qty int NOT NULL, PRIMARY KEY (OrderId, LineNo), FOREIGN KEY (OrderId) REFERENCES Orders(OrderId));
