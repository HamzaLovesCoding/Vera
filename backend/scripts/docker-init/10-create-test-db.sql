-- Runs once, when the docker-compose Postgres volume is first created.
-- The "vera" database is created by POSTGRES_DB; this adds the test database.
CREATE DATABASE vera_test;
