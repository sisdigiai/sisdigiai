-- 279 — A ficha de cada ideia da Receita ganha os PASSOS: o que precisa ser feito, por quem, em que estado (02/12/2026).
--
-- QUEM ESCREVEU: o Agente de Receita, direto no `main`, por pedido do dono no canal dele em 02/12/2026
-- ("ter as páginas das ideias individuais, para irmos incluindo tudo que precisa ser feito para cada ideia",
-- "controlada por ti, via banco e o front") e pelo "Sim, na ficha" dele à pergunta de onde os passos moram.
--
-- O PROBLEMA: a ficha (224) diz o que a ideia é, quanto pode dar e o que trava. Não diz o que se faz na
-- segunda-feira, nem em quem a ideia está parada. Isso morava em conversa e no estado diário do agente.
--
-- TRÊS DECISÕES DE DESENHO:
--
-- 1. Os passos têm UMA porta de escrita: a carga (`Cockpit/scripts/receita-passos-sync.mjs`, a partir de
--    `Cockpit/receita/passos/<slug>.md`) ou staff, pela RPC. A RPC troca a lista INTEIRA da ideia: a fonte
--    é o arquivo, e o git guarda a história. Não há edição passo a passo na tela nesta versão.
--
-- 2. A ESCOLHA do dono continua onde estava (224). Gravar passos não toca em `receita.ideia`.
--
-- 3. Régua dos números (Harness/regua-dos-numeros.md §4): passo feito leva a DATA em que foi feito; passo
--    travado leva o MOTIVO; prazo que não existe é nulo, nunca uma data inventada.

create table if not exists receita.ideia_passo (
  ideia_slug text not null references receita.ideia (slug) on delete cascade,
  ordem integer not null check (ordem >= 1),
  texto text not null check (btrim(texto) <> ''),
  -- Sem acento e sem lista fechada: agente novo na casa não pode pedir migration. O rótulo é da tela.
  quem text not null check (quem ~ '^[a-z0-9_]+$'),
  estado text not null check (estado in ('a_fazer', 'fazendo', 'feito', 'travado')),
  prazo date,
  feito_em date,
  nota text,
  atualizado_em timestamptz not null default now(),
  primary key (ideia_slug, ordem),
  check (estado <> 'feito' or feito_em is not null),
  check (estado = 'feito' or feito_em is null),
  check (estado <> 'travado' or (nota is not null and btrim(nota) <> ''))
);

comment on table receita.ideia_passo is 'Um passo por linha, dentro de uma ideia da Receita. Vem de Cockpit/receita/passos/<slug>.md pela carga, que troca a lista inteira da ideia.';
comment on column receita.ideia_passo.quem is 'De quem é o passo: dono, receita, loja, mkt, mkt_clearix, eco, app. Texto sem acento; o rótulo é da tela.';
comment on column receita.ideia_passo.prazo is 'Data combinada. Nulo = sem data; a tela diz "sem data", não inventa.';
comment on column receita.ideia_passo.nota is 'Onde está o resultado, ou o motivo de estar travado (obrigatória quando travado).';

alter table receita.ideia_passo enable row level security;

drop policy if exists le_staff on receita.ideia_passo;
create policy le_staff on receita.ideia_passo for select to authenticated using (public.is_staff());

grant select on receita.ideia_passo to authenticated;

-- ─────────────────────────────────────────────────────────────── a view da ficha ganha a coluna `passos`
-- Coluna nova no FIM (create or replace não deixa mexer no meio). Invoker: a RLS das duas tabelas vale.

create or replace view public.v_receita_ideias
with (security_invoker = true) as
select i.slug, i.codigo, i.ordem, i.titulo, i.grupo, i.veredito, i.resumo, i.conta, i.dias, i.prova,
       i.origem, i.secoes, i.escolha, i.escolha_nota, i.escolha_por, i.escolha_em, i.atualizado_em,
       coalesce((select jsonb_agg(jsonb_build_object(
                          'ordem', p.ordem, 'texto', p.texto, 'quem', p.quem, 'estado', p.estado,
                          'prazo', p.prazo, 'feito_em', p.feito_em, 'nota', p.nota,
                          'atualizado_em', p.atualizado_em) order by p.ordem)
                   from receita.ideia_passo p where p.ideia_slug = i.slug), '[]'::jsonb) as passos
  from receita.ideia i;

grant select on public.v_receita_ideias to authenticated;

-- ─────────────────────────────────────────────────────────────── escrita: a lista inteira de uma ideia

create or replace function public.rpc_receita_gravar_passos(p_slug text, p_passos jsonb)
returns integer
language plpgsql
security definer
set search_path to ''
as $function$
declare v_n integer;
begin
  if not (public.is_staff() or session_user = 'postgres') then
    raise exception 'apenas staff ou a carga grava passos de ideia' using errcode = 'insufficient_privilege';
  end if;
  if p_passos is null or jsonb_typeof(p_passos) <> 'array' then
    raise exception 'passos tem de ser uma lista (pode ser vazia)';
  end if;
  if not exists (select 1 from receita.ideia where slug = p_slug) then
    raise exception 'ideia % nao existe', p_slug;
  end if;

  -- Troca a lista inteira: a fonte é o arquivo do Cockpit. Se uma linha nova for recusada pelos `check`,
  -- a função inteira falha e a lista antiga continua lá.
  delete from receita.ideia_passo where ideia_slug = p_slug;

  insert into receita.ideia_passo (ideia_slug, ordem, texto, quem, estado, prazo, feito_em, nota)
  select p_slug, t.ordem::integer, e ->> 'texto', e ->> 'quem', e ->> 'estado',
         (e ->> 'prazo')::date, (e ->> 'feito_em')::date, nullif(btrim(coalesce(e ->> 'nota', '')), '')
    from jsonb_array_elements(p_passos) with ordinality as t(e, ordem);
  get diagnostics v_n = row_count;
  return v_n;
end;
$function$;

revoke all on function public.rpc_receita_gravar_passos(text, jsonb) from public, anon;
grant execute on function public.rpc_receita_gravar_passos(text, jsonb) to authenticated;

-- ─────────────────────────────────────────────────────────────── PROVAS

-- PROVA 1 — a view continua invoker (R-043) depois do replace.
do $$
begin
  if not exists (
    select 1 from pg_class c join pg_namespace n on n.oid = c.relnamespace
     where n.nspname = 'public' and c.relname = 'v_receita_ideias'
       and c.reloptions @> array['security_invoker=true']) then
    raise exception 'PROVA_279_FALHOU: v_receita_ideias perdeu o security_invoker';
  end if;
end $$;

-- PROVA 2 — `authenticated` consegue pedir a coluna nova junto das antigas (prova GRANT, não RLS).
do $$
declare v integer;
begin
  set local role authenticated;
  select count(slug || codigo || titulo || secoes::text || passos::text || atualizado_em::text)
    into v from public.v_receita_ideias;
  reset role;
exception when others then
  reset role;
  raise exception 'PROVA_279_FALHOU: authenticated nao le a view com a coluna passos: %', sqlerrm;
end $$;

-- PROVA 3 — escrita fechada: `authenticated` não tem escrita direta na tabela nova.
do $$
declare v text;
begin
  select string_agg(privilege_type, ', ') into v
    from information_schema.role_table_grants
   where grantee = 'authenticated' and table_schema = 'receita' and table_name = 'ideia_passo'
     and privilege_type in ('INSERT', 'UPDATE', 'DELETE', 'TRUNCATE');
  if v is not null then
    raise exception 'PROVA_279_FALHOU: authenticated tem escrita direta em receita.ideia_passo: %', v;
  end if;
end $$;

-- PROVA 4 — ida e volta: grava três, regrava dois, a view devolve os dois na ordem, e a ESCOLHA da ideia
-- não é tocada. Linhas de prova saem no fim: rascunho da própria transação.
do $$
declare v_n integer; v jsonb; v_escolha text;
begin
  perform public.rpc_receita_gravar_ideia('prova-279', 'P279', 9999, 'Prova da 279', 'prova', 'fraca',
    'linha de prova', null, null, null, null, '[]'::jsonb);
  update receita.ideia set escolha = 'foco', escolha_por = 'prova', escolha_em = now() where slug = 'prova-279';

  v_n := public.rpc_receita_gravar_passos('prova-279', '[
    {"texto":"um","quem":"receita","estado":"feito","feito_em":"2026-12-02"},
    {"texto":"dois","quem":"dono","estado":"a_fazer","prazo":"2026-12-05"},
    {"texto":"tres","quem":"eco","estado":"travado","nota":"espera a palavra do dono"}]'::jsonb);
  if v_n <> 3 then raise exception 'PROVA_279_FALHOU: gravou % passos, esperava 3', v_n; end if;

  v_n := public.rpc_receita_gravar_passos('prova-279', '[
    {"texto":"dois","quem":"dono","estado":"fazendo"},
    {"texto":"um","quem":"receita","estado":"feito","feito_em":"2026-12-02","nota":"onde esta"}]'::jsonb);
  select passos into v from public.v_receita_ideias where slug = 'prova-279';
  select escolha into v_escolha from receita.ideia where slug = 'prova-279';
  delete from receita.ideia where slug = 'prova-279';

  if v_n <> 2 or jsonb_array_length(v) <> 2 then
    raise exception 'PROVA_279_FALHOU: regravar nao trocou a lista (%, %)', v_n, v;
  end if;
  if v -> 0 ->> 'texto' <> 'dois' or v -> 0 ->> 'estado' <> 'fazendo' or v -> 0 ->> 'prazo' is not null
     or v -> 1 ->> 'feito_em' <> '2026-12-02' or v -> 1 ->> 'nota' <> 'onde esta' then
    raise exception 'PROVA_279_FALHOU: a view nao devolveu os passos como gravados: %', v;
  end if;
  if v_escolha is distinct from 'foco' then
    raise exception 'PROVA_279_FALHOU: gravar passos mexeu na escolha do dono (ficou %)', v_escolha;
  end if;
  if exists (select 1 from receita.ideia_passo where ideia_slug = 'prova-279') then
    raise exception 'PROVA_279_FALHOU: apagar a ideia nao levou os passos';
  end if;
end $$;

-- PROVA 5 — as três recusas: feito sem data, travado sem motivo, ideia que não existe. E a recusa não
-- pode apagar a lista que já estava.
do $$
declare v_ok boolean; v_n integer;
begin
  perform public.rpc_receita_gravar_ideia('prova-279b', 'P279B', 9998, 'Prova da 279 b', 'prova', 'fraca',
    'linha de prova', null, null, null, null, '[]'::jsonb);
  perform public.rpc_receita_gravar_passos('prova-279b', '[{"texto":"fica","quem":"receita","estado":"a_fazer"}]'::jsonb);

  v_ok := false;
  begin
    perform public.rpc_receita_gravar_passos('prova-279b', '[{"texto":"x","quem":"receita","estado":"feito"}]'::jsonb);
  exception when check_violation then v_ok := true;
  end;
  if not v_ok then raise exception 'PROVA_279_FALHOU: aceitou passo feito sem data'; end if;

  v_ok := false;
  begin
    perform public.rpc_receita_gravar_passos('prova-279b', '[{"texto":"x","quem":"eco","estado":"travado"}]'::jsonb);
  exception when check_violation then v_ok := true;
  end;
  if not v_ok then raise exception 'PROVA_279_FALHOU: aceitou passo travado sem motivo'; end if;

  v_ok := false;
  begin
    perform public.rpc_receita_gravar_passos('prova-279-nao-existe', '[]'::jsonb);
  exception when others then v_ok := true;
  end;
  if not v_ok then raise exception 'PROVA_279_FALHOU: aceitou passos de ideia que nao existe'; end if;

  select count(*) into v_n from receita.ideia_passo where ideia_slug = 'prova-279b' and texto = 'fica';
  delete from receita.ideia where slug = 'prova-279b';
  if v_n <> 1 then
    raise exception 'PROVA_279_FALHOU: a lista recusada apagou a que ja estava (sobrou %)', v_n;
  end if;
end $$;

-- ─────────────────────────────────────────────────────────────── a quem serve cada porta (regra 5 do README)

comment on view public.v_receita_ideias is 'Consumidor: página Receita do app digiai, aba Ideias, e qualquer agente que precise saber o foco escolhido e os passos de cada ideia. Grant: select a authenticated, porque a view é invoker e a RLS de receita.ideia e receita.ideia_passo já limita a staff.';
comment on function public.rpc_receita_gravar_passos(text, jsonb) is 'Consumidor: a carga Cockpit/scripts/receita-passos-sync.mjs e staff. Grant: execute a authenticated, porque o portão está dentro (is_staff ou a identidade da carga). Troca a lista inteira de passos da ideia; não toca na escolha do dono.';
