-- Development only: the application connects as switchyard_app, which does not own any table.
-- Use a real secret outside local development.
CREATE ROLE switchyard_app LOGIN PASSWORD 'switchyard_app';
