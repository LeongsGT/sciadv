-- 0029_tour.sql
-- Tour de primeiro uso (backlog 100): fica marcado por pessoa, para não aparecer de novo em
-- outro computador do escritório.
alter table app.preferencias_usuario add column if not exists tour_concluido_em timestamptz;
