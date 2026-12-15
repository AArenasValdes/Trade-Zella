begin;
alter table public.trades drop constraint trades_psychology_tag_valid;
alter table public.trades add constraint trades_psychology_tag_valid check (psychology_tag in (
  'A+ Alineado al Contexto HTF', 'Contra Contexto Mayor', 'Entrada Anticipada (Antes de 9:30)',
  'FOMO (Perseguir Precio)', 'Revenge Trade', 'Overtrading',
  'Regla Violada (Cerrado antes de TP/SL)', 'Sin clasificar',
  'Ejecución correcta', 'Desviación del plan', 'Entrada anticipada', 'Salida anticipada'
));
commit;
