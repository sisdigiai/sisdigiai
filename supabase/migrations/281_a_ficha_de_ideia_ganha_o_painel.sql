-- 281 — A ficha de cada ideia da Receita ganha o PAINEL: números, gráficos e riscos em forma de dado (03/12/2026).
--
-- QUEM ESCREVEU: o Agente de Receita, direto no `main`, por pedido do dono no canal dele em 03/12/2026. Ele leu a
-- ficha D56 e disse "muita informação bagunçada, sem diagramação, e nem nada cards, gráficos"; viu um mock com
-- três desenhos (`Cockpit/receita/mocks/detalhe-ideia-3-opcoes-2026-12-03.html`), escolheu o terceiro, pediu um
-- quadro de andamento e abas no lugar do menu ("cada menu uma aba"), e respondeu "Sim, este desenho".
--
-- O PROBLEMA: a ficha (224) só sabe guardar parágrafo e lista. Um gráfico precisa do NÚMERO como número, com o
-- rótulo, a data e a fonte ao lado. Escrever o número dentro do código da tela pediria um deploy a cada medição
-- nova, e deixaria o dado longe do arquivo do Cockpit onde ele nasce.
--
-- TRÊS DECISÕES DE DESENHO:
--
-- 1. O painel é UM documento por ideia (`jsonb`), não uma tabela por tipo de gráfico. A forma dos blocos é da
--    tela e da carga (`Cockpit/scripts/receita-paineis-sync.mjs`, que confere tipo por tipo antes de gravar); o
--    banco só garante o que protege a tela de cair: é objeto, tem a lista `abas`, e os riscos são lista.
--
-- 2. UMA porta de escrita, como nos passos (279): a carga ou staff, pela RPC, que troca o painel INTEIRO da
--    ideia. A fonte é `Cockpit/receita/paineis/<slug>.json` e o git guarda a história.
--
-- 3. Ideia sem painel continua inteira: a view devolve `painel` nulo e a tela monta as abas com as seções da
--    ficha. Nada do que a 224 e a 279 gravam é tocado.

create table if not exists receita.ideia_painel (
  ideia_slug text primary key references receita.ideia (slug) on delete cascade,
  painel jsonb not null,
  atualizado_em timestamptz not null default now(),
  check (jsonb_typeof(painel) = 'object'),
  -- coalesce: sem a chave, `jsonb_typeof` devolve nulo e um `check` nulo deixaria passar.
  check (coalesce(jsonb_typeof(painel -> 'abas'), '') = 'array'),
  check (not (painel ? 'riscos') or jsonb_typeof(painel -> 'riscos') = 'array')
);

comment on table receita.ideia_painel is 'O painel de uma ideia da Receita: riscos fixos e abas com número, frase e blocos de gráfico. Vem de Cockpit/receita/paineis/<slug>.json pela carga, que troca o documento inteiro.';
comment on column receita.ideia_painel.painel is 'Documento conferido pela carga: { riscos: [...], abas: [{ id, nome, conta, pergunta, numero, frase, blocos: [...] }] }. Todo número leva a fonte e a data no próprio bloco.';

alter table receita.ideia_painel enable row level security;

drop policy if exists le_staff on receita.ideia_painel;
create policy le_staff on receita.ideia_painel for select to authenticated using (public.is_staff());

grant select on receita.ideia_painel to authenticated;

-- ─────────────────────────────────────────────────────────────── a view da ficha ganha a coluna `painel`
-- Coluna nova no FIM (create or replace não deixa mexer no meio). Invoker: a RLS das três tabelas vale.

create or replace view public.v_receita_ideias
with (security_invoker = true) as
select i.slug, i.codigo, i.ordem, i.titulo, i.grupo, i.veredito, i.resumo, i.conta, i.dias, i.prova,
       i.origem, i.secoes, i.escolha, i.escolha_nota, i.escolha_por, i.escolha_em, i.atualizado_em,
       coalesce((select jsonb_agg(jsonb_build_object(
                          'ordem', p.ordem, 'texto', p.texto, 'quem', p.quem, 'estado', p.estado,
                          'prazo', p.prazo, 'feito_em', p.feito_em, 'nota', p.nota,
                          'atualizado_em', p.atualizado_em) order by p.ordem)
                   from receita.ideia_passo p where p.ideia_slug = i.slug), '[]'::jsonb) as passos,
       (select n.painel || jsonb_build_object('atualizado_em', n.atualizado_em)
          from receita.ideia_painel n where n.ideia_slug = i.slug) as painel
  from receita.ideia i;

grant select on public.v_receita_ideias to authenticated;

-- ─────────────────────────────────────────────────────────────── escrita: o painel inteiro de uma ideia

create or replace function public.rpc_receita_gravar_painel(p_slug text, p_painel jsonb)
returns integer
language plpgsql
security definer
set search_path to ''
as $function$
begin
  if not (public.is_staff() or session_user = 'postgres') then
    raise exception 'apenas staff ou a carga grava painel de ideia' using errcode = 'insufficient_privilege';
  end if;
  if not exists (select 1 from receita.ideia where slug = p_slug) then
    raise exception 'ideia % nao existe', p_slug;
  end if;

  -- Painel nulo tira o painel: a ficha volta às abas das seções escritas.
  if p_painel is null then
    delete from receita.ideia_painel where ideia_slug = p_slug;
    return 0;
  end if;

  -- Troca o documento inteiro. Se os `check` recusarem o novo, o antigo continua lá.
  insert into receita.ideia_painel (ideia_slug, painel, atualizado_em)
  values (p_slug, p_painel, now())
  on conflict (ideia_slug) do update set painel = excluded.painel, atualizado_em = excluded.atualizado_em;
  return jsonb_array_length(p_painel -> 'abas');
end;
$function$;

revoke all on function public.rpc_receita_gravar_painel(text, jsonb) from public, anon;
grant execute on function public.rpc_receita_gravar_painel(text, jsonb) to authenticated;

-- ─────────────────────────────────────────────────────────────── PROVAS

-- PROVA 1 — a view continua invoker (R-043) depois do replace.
do $$
begin
  if not exists (
    select 1 from pg_class c join pg_namespace n on n.oid = c.relnamespace
     where n.nspname = 'public' and c.relname = 'v_receita_ideias'
       and c.reloptions @> array['security_invoker=true']) then
    raise exception 'PROVA_281_FALHOU: v_receita_ideias perdeu o security_invoker';
  end if;
end $$;

-- PROVA 2 — `authenticated` consegue pedir a coluna nova junto das antigas (prova GRANT, não RLS).
do $$
declare v integer;
begin
  set local role authenticated;
  select count(slug || codigo || titulo || secoes::text || passos::text || coalesce(painel::text, '') || atualizado_em::text)
    into v from public.v_receita_ideias;
  reset role;
exception when others then
  reset role;
  raise exception 'PROVA_281_FALHOU: authenticated nao le a view com a coluna painel: %', sqlerrm;
end $$;

-- PROVA 3 — escrita fechada: `authenticated` não tem escrita direta na tabela nova.
do $$
declare v text;
begin
  select string_agg(privilege_type, ', ') into v
    from information_schema.role_table_grants
   where grantee = 'authenticated' and table_schema = 'receita' and table_name = 'ideia_painel'
     and privilege_type in ('INSERT', 'UPDATE', 'DELETE', 'TRUNCATE');
  if v is not null then
    raise exception 'PROVA_281_FALHOU: authenticated tem escrita direta em receita.ideia_painel: %', v;
  end if;
end $$;

-- PROVA 4 — ida e volta: grava, regrava, a view devolve o último com a data; passos e ESCOLHA não são tocados;
-- ideia sem painel devolve nulo; painel nulo tira o painel. Linhas de prova saem no fim: rascunho da transação.
do $$
declare v_n integer; v jsonb; v_escolha text; v_passos integer;
begin
  perform public.rpc_receita_gravar_ideia('prova-281', 'P281', 9999, 'Prova da 281', 'prova', 'fraca',
    'linha de prova', null, null, null, null, '[]'::jsonb);
  update receita.ideia set escolha = 'foco', escolha_por = 'prova', escolha_em = now() where slug = 'prova-281';
  perform public.rpc_receita_gravar_passos('prova-281', '[{"texto":"fica","quem":"receita","estado":"a_fazer"}]'::jsonb);

  select painel into v from public.v_receita_ideias where slug = 'prova-281';
  if v is not null then raise exception 'PROVA_281_FALHOU: ideia sem painel devolveu %', v; end if;

  v_n := public.rpc_receita_gravar_painel('prova-281', '{"abas":[{"id":"a","nome":"A","blocos":[]},{"id":"b","nome":"B","blocos":[]}]}'::jsonb);
  if v_n <> 2 then raise exception 'PROVA_281_FALHOU: gravou % abas, esperava 2', v_n; end if;

  v_n := public.rpc_receita_gravar_painel('prova-281', '{"riscos":[{"titulo":"r","texto":"t"}],"abas":[{"id":"c","nome":"C","blocos":[]}]}'::jsonb);
  select painel into v from public.v_receita_ideias where slug = 'prova-281';
  select escolha into v_escolha from receita.ideia where slug = 'prova-281';
  select count(*) into v_passos from receita.ideia_passo where ideia_slug = 'prova-281';

  if v_n <> 1 or v -> 'abas' -> 0 ->> 'id' <> 'c' or jsonb_array_length(v -> 'riscos') <> 1 or v ->> 'atualizado_em' is null then
    raise exception 'PROVA_281_FALHOU: regravar nao trocou o painel (%, %)', v_n, v;
  end if;
  if v_escolha is distinct from 'foco' or v_passos <> 1 then
    raise exception 'PROVA_281_FALHOU: gravar painel mexeu na escolha (%) ou nos passos (%)', v_escolha, v_passos;
  end if;

  perform public.rpc_receita_gravar_painel('prova-281', null);
  select painel into v from public.v_receita_ideias where slug = 'prova-281';
  if v is not null then raise exception 'PROVA_281_FALHOU: painel nulo nao tirou o painel'; end if;

  perform public.rpc_receita_gravar_painel('prova-281', '{"abas":[]}'::jsonb);
  delete from receita.ideia where slug = 'prova-281';
  if exists (select 1 from receita.ideia_painel where ideia_slug = 'prova-281') then
    raise exception 'PROVA_281_FALHOU: apagar a ideia nao levou o painel';
  end if;
end $$;

-- PROVA 5 — as recusas: documento que não é objeto, sem a lista de abas, riscos que não são lista, ideia que
-- não existe. E a recusa não pode apagar o painel que já estava.
do $$
declare v_ok boolean; v jsonb; r text;
begin
  perform public.rpc_receita_gravar_ideia('prova-281b', 'P281B', 9998, 'Prova da 281 b', 'prova', 'fraca',
    'linha de prova', null, null, null, null, '[]'::jsonb);
  perform public.rpc_receita_gravar_painel('prova-281b', '{"abas":[{"id":"fica","nome":"Fica","blocos":[]}]}'::jsonb);

  foreach r in array array['[1,2]', '{"riscos":[]}', '{"abas":{}}', '{"abas":[],"riscos":"texto"}'] loop
    v_ok := false;
    begin
      perform public.rpc_receita_gravar_painel('prova-281b', r::jsonb);
    exception when check_violation then v_ok := true;
    end;
    if not v_ok then raise exception 'PROVA_281_FALHOU: aceitou painel fora da forma: %', r; end if;
  end loop;

  v_ok := false;
  begin
    perform public.rpc_receita_gravar_painel('prova-281-nao-existe', '{"abas":[]}'::jsonb);
  exception when others then v_ok := true;
  end;
  if not v_ok then raise exception 'PROVA_281_FALHOU: aceitou painel de ideia que nao existe'; end if;

  select painel into v from receita.ideia_painel where ideia_slug = 'prova-281b';
  delete from receita.ideia where slug = 'prova-281b';
  if v -> 'abas' -> 0 ->> 'id' is distinct from 'fica' then
    raise exception 'PROVA_281_FALHOU: o painel recusado apagou o que ja estava (sobrou %)', v;
  end if;
end $$;

-- ─────────────────────────────────────────────────────────────── a quem serve cada porta (regra 5 do README)

comment on view public.v_receita_ideias is 'Consumidor: página Receita do app digiai, aba Ideias, e qualquer agente que precise saber o foco escolhido, os passos e o painel de cada ideia. Grant: select a authenticated, porque a view é invoker e a RLS de receita.ideia, receita.ideia_passo e receita.ideia_painel já limita a staff.';
comment on function public.rpc_receita_gravar_painel(text, jsonb) is 'Consumidor: a carga Cockpit/scripts/receita-paineis-sync.mjs e staff. Grant: execute a authenticated, porque o portão está dentro (is_staff ou a identidade da carga). Troca o painel inteiro da ideia (nulo tira); não toca na escolha do dono nem nos passos.';
