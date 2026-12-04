-- 282 — O "ok" do dono em item da ficha de ideia da Receita vira dado (03/12/2026).
--
-- QUEM ESCREVEU: o Agente de Receita, direto no `main` (exceção de 12/11 da R-051), por palavra do dono no
-- canal dele em 03/12/2026. A regra é dele, com as palavras dele: "o ok só registra a decisão e libera o
-- agente". O que sai da casa, move dinheiro ou cria cadastro continua pedindo a palavra dele no canal de cada um.
--
-- O PROBLEMA: o quadro de andamento (279, 281) se arruma pelo estado gravado de cada passo, mas a decisão do
-- dono sobre um item (por exemplo, quais peças entram na primeira ótica de fora) só existia em conversa. O
-- agente dono da peça não tinha onde ler que podia começar.
--
-- QUATRO DECISÕES DE DESENHO:
--
-- 1. O ok mora em TABELA PRÓPRIA, com chave de texto. As cargas trocam a ficha, os passos e o painel inteiros;
--    nenhuma delas toca nesta tabela. Recarregar o texto não desfaz a decisão (mesma regra da escolha, 224).
--
-- 2. Só se dá ok no que o Receita OFERECEU: a chave tem de existir no painel gravado da ideia (campo `ok` de um
--    cartão). Chave solta é recusada. Tirar o ok não exige isso: item que saiu do painel ainda pode ser limpo.
--
-- 3. O PORTÃO É O PAPEL NO BANCO (R-037): `is_super_admin()`, que hoje resolve um único login ativo, o do dono.
--    Sem `or session_user = 'postgres'`: a carga e qualquer agente são RECUSADOS. Quem prepara não dá o ok.
--
-- 4. O ok NÃO executa nada. Não muda estado de passo, não chama outro sistema, não avisa ninguém. É um registro
--    com quem e quando; a tela e os agentes leem.

create table if not exists receita.ideia_ok (
  ideia_slug text not null references receita.ideia (slug) on delete cascade,
  chave text not null check (chave ~ '^[a-z0-9][a-z0-9-]{1,59}$'),
  por text not null check (btrim(por) <> ''),
  em timestamptz not null default now(),
  primary key (ideia_slug, chave)
);

comment on table receita.ideia_ok is 'O ok do dono em um item oferecido pelo painel de uma ideia da Receita. Registra a decisão e libera o agente; não executa nada. Só entra pela RPC, com papel super_admin.';
comment on column receita.ideia_ok.chave is 'A chave do item, igual ao campo `ok` do cartão no painel (Cockpit/receita/paineis/<slug>.json). Minúsculas, números e hífen.';
comment on column receita.ideia_ok.por is 'Quem deu o ok: o e-mail do login, ou o id dele se o token não trouxer e-mail.';

alter table receita.ideia_ok enable row level security;

drop policy if exists le_staff on receita.ideia_ok;
create policy le_staff on receita.ideia_ok for select to authenticated using (public.is_staff());

grant select on receita.ideia_ok to authenticated;

-- ─────────────────────────────────────────────────────────────── a view da ficha ganha a coluna `oks`
-- Coluna nova no FIM (create or replace não deixa mexer no meio). Invoker: a RLS das tabelas vale.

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
          from receita.ideia_painel n where n.ideia_slug = i.slug) as painel,
       coalesce((select jsonb_agg(jsonb_build_object('chave', o.chave, 'por', o.por, 'em', o.em)
                                  order by o.em, o.chave)
                   from receita.ideia_ok o where o.ideia_slug = i.slug), '[]'::jsonb) as oks
  from receita.ideia i;

grant select on public.v_receita_ideias to authenticated;

-- ─────────────────────────────────────────────────────────────── escrita: dar ou tirar o ok (só o dono)

create or replace function public.rpc_receita_dar_ok(p_slug text, p_chave text, p_ok boolean default true)
returns boolean
language plpgsql
security definer
set search_path to ''
as $function$
declare v_n integer;
begin
  -- Sem `or session_user = 'postgres'`: a carga NÃO dá ok. O papel vem de iam.users, não de constante.
  if not public.is_super_admin() then
    raise exception 'apenas o dono da ok em item de ideia' using errcode = 'insufficient_privilege';
  end if;
  if p_ok is null then
    raise exception 'diga se e para dar (true) ou tirar (false) o ok';
  end if;

  if p_ok then
    if not exists (select 1 from receita.ideia_painel n
                    where n.ideia_slug = p_slug
                      and jsonb_path_exists(n.painel, '$.** ? (@.ok == $c)', jsonb_build_object('c', p_chave))) then
      raise exception 'a ideia % nao oferece o item % para ok', p_slug, p_chave;
    end if;
    insert into receita.ideia_ok (ideia_slug, chave, por)
    values (p_slug, p_chave, coalesce(nullif(btrim(auth.jwt() ->> 'email'), ''), auth.uid()::text))
    on conflict (ideia_slug, chave) do nothing;
  else
    delete from receita.ideia_ok where ideia_slug = p_slug and chave = p_chave;
  end if;

  get diagnostics v_n = row_count;
  return v_n > 0;
end;
$function$;

revoke all on function public.rpc_receita_dar_ok(text, text, boolean) from public, anon;
grant execute on function public.rpc_receita_dar_ok(text, text, boolean) to authenticated;

-- ─────────────────────────────────────────────────────────────── PROVAS

-- PROVA 1 — a view continua invoker (R-043) depois do replace.
do $$
begin
  if not exists (
    select 1 from pg_class c join pg_namespace n on n.oid = c.relnamespace
     where n.nspname = 'public' and c.relname = 'v_receita_ideias'
       and c.reloptions @> array['security_invoker=true']) then
    raise exception 'PROVA_282_FALHOU: v_receita_ideias perdeu o security_invoker';
  end if;
end $$;

-- PROVA 2 — `authenticated` consegue pedir a coluna nova junto das antigas (prova GRANT, não RLS).
do $$
declare v integer;
begin
  set local role authenticated;
  select count(slug || codigo || titulo || secoes::text || passos::text || coalesce(painel::text, '') || oks::text)
    into v from public.v_receita_ideias;
  reset role;
exception when others then
  reset role;
  raise exception 'PROVA_282_FALHOU: authenticated nao le a view com a coluna oks: %', sqlerrm;
end $$;

-- PROVA 3 — escrita fechada: `authenticated` não tem escrita direta na tabela nova.
do $$
declare v text;
begin
  select string_agg(privilege_type, ', ') into v
    from information_schema.role_table_grants
   where grantee = 'authenticated' and table_schema = 'receita' and table_name = 'ideia_ok'
     and privilege_type in ('INSERT', 'UPDATE', 'DELETE', 'TRUNCATE');
  if v is not null then
    raise exception 'PROVA_282_FALHOU: authenticated tem escrita direta em receita.ideia_ok: %', v;
  end if;
end $$;

-- PROVA 4 — a carga NÃO dá ok. A migration corre como postgres, que é a identidade da carga e de todo agente.
do $$
declare v_recusou boolean := false;
begin
  perform public.rpc_receita_gravar_ideia('prova-282', 'P282', 9999, 'Prova da 282', 'prova', 'fraca',
    'linha de prova', null, null, null, null, '[]'::jsonb);
  perform public.rpc_receita_gravar_painel('prova-282',
    '{"abas":[{"id":"a","nome":"a","conta":"a","pergunta":"a","blocos":[{"tipo":"quadro","colunas":[{"titulo":"c","cartoes":[{"titulo":"peca","ok":"peca-um","fila":"Montar: peca"}]}]}]}]}'::jsonb);
  begin
    perform public.rpc_receita_dar_ok('prova-282', 'peca-um', true);
  exception when insufficient_privilege then v_recusou := true;
  end;
  if not v_recusou or exists (select 1 from receita.ideia_ok where ideia_slug = 'prova-282') then
    delete from receita.ideia where slug = 'prova-282';
    raise exception 'PROVA_282_FALHOU: a carga conseguiu dar ok; a porta esta aberta para agente';
  end if;
end $$;

-- PROVA 5 — com o papel do dono (o token é simulado só dentro desta transação, na ideia de prova): aceita o
-- item oferecido, recusa o que o painel não oferece, repetir não duplica, a view devolve, regravar o painel
-- e os passos NÃO desfaz o ok, tirar apaga. E um login qualquer, sem papel, é recusado.
do $$
declare v_dono uuid; v_n integer; v jsonb; v_ok boolean; v_recusou boolean;
begin
  select auth_id into v_dono from iam.users
   where role = 'super_admin' and status = 'active' and deleted_at is null limit 1;
  if v_dono is null then raise exception 'PROVA_282_FALHOU: nenhum super_admin ativo em iam.users'; end if;

  -- login sem papel
  perform set_config('request.jwt.claims', jsonb_build_object('sub', gen_random_uuid(), 'email', 'ninguem@prova')::text, true);
  perform set_config('request.jwt.claim.sub', (current_setting('request.jwt.claims')::jsonb ->> 'sub'), true);
  v_recusou := false;
  begin perform public.rpc_receita_dar_ok('prova-282', 'peca-um', true);
  exception when insufficient_privilege then v_recusou := true; end;
  if not v_recusou then raise exception 'PROVA_282_FALHOU: login sem papel conseguiu dar ok'; end if;

  -- papel do dono
  perform set_config('request.jwt.claims', jsonb_build_object('sub', v_dono, 'email', 'prova-282@prova')::text, true);
  perform set_config('request.jwt.claim.sub', v_dono::text, true);

  v_recusou := false;
  begin perform public.rpc_receita_dar_ok('prova-282', 'peca-que-nao-existe', true);
  exception when others then v_recusou := true; end;
  if not v_recusou then raise exception 'PROVA_282_FALHOU: aceitou ok em item que o painel nao oferece'; end if;

  v_ok := public.rpc_receita_dar_ok('prova-282', 'peca-um', true);
  if not v_ok then raise exception 'PROVA_282_FALHOU: o dono nao conseguiu dar ok em item oferecido'; end if;
  v_ok := public.rpc_receita_dar_ok('prova-282', 'peca-um', true);
  select count(*) into v_n from receita.ideia_ok where ideia_slug = 'prova-282';
  if v_ok or v_n <> 1 then raise exception 'PROVA_282_FALHOU: repetir o ok duplicou ou disse que mudou (%, %)', v_ok, v_n; end if;

  -- as cargas regravam painel e passos; o ok fica
  perform set_config('request.jwt.claims', '', true);
  perform set_config('request.jwt.claim.sub', '', true);
  perform public.rpc_receita_gravar_painel('prova-282',
    '{"abas":[{"id":"a","nome":"a","conta":"a","pergunta":"a","blocos":[{"tipo":"texto","texto":"sem o item"}]}]}'::jsonb);
  perform public.rpc_receita_gravar_passos('prova-282', '[{"texto":"um","quem":"receita","estado":"a_fazer"}]'::jsonb);
  select oks into v from public.v_receita_ideias where slug = 'prova-282';
  if jsonb_array_length(v) <> 1 or v -> 0 ->> 'chave' <> 'peca-um' or v -> 0 ->> 'por' <> 'prova-282@prova' or v -> 0 ->> 'em' is null then
    raise exception 'PROVA_282_FALHOU: a view nao devolveu o ok como gravado, ou a carga o desfez: %', v;
  end if;

  -- tirar: vale mesmo com o item fora do painel
  perform set_config('request.jwt.claims', jsonb_build_object('sub', v_dono, 'email', 'prova-282@prova')::text, true);
  perform set_config('request.jwt.claim.sub', v_dono::text, true);
  v_ok := public.rpc_receita_dar_ok('prova-282', 'peca-um', false);
  select count(*) into v_n from receita.ideia_ok where ideia_slug = 'prova-282';
  perform set_config('request.jwt.claims', '', true);
  perform set_config('request.jwt.claim.sub', '', true);
  if not v_ok or v_n <> 0 then raise exception 'PROVA_282_FALHOU: tirar o ok nao apagou (%, %)', v_ok, v_n; end if;

  delete from receita.ideia where slug = 'prova-282';
  if exists (select 1 from receita.ideia_painel where ideia_slug = 'prova-282')
     or exists (select 1 from receita.ideia_ok where ideia_slug = 'prova-282') then
    raise exception 'PROVA_282_FALHOU: sobrou linha de prova';
  end if;
end $$;

-- PROVA 6 — nenhuma decisão real foi criada por esta migration.
do $$
declare v_n integer;
begin
  select count(*) into v_n from receita.ideia_ok;
  if v_n <> 0 then raise exception 'PROVA_282_FALHOU: a tabela do ok nasceu com % linha(s)', v_n; end if;
end $$;

-- ─────────────────────────────────────────────────────────────── a quem serve cada porta (regra 5 do README)

comment on view public.v_receita_ideias is 'Consumidor: página Receita do app digiai, aba Ideias, e qualquer agente que precise saber o foco escolhido, os passos, o painel e os itens com ok do dono em cada ideia. Grant: select a authenticated, porque a view é invoker e a RLS das tabelas de receita já limita a staff.';
comment on function public.rpc_receita_dar_ok(text, text, boolean) is 'Consumidor: o botão "Dar ok" da ficha de ideia, na página Receita do app digiai. Grant: execute a authenticated, porque o portão está dentro (só is_super_admin, lido de iam.users). A carga e os agentes são recusados de propósito. Registra ou tira o ok de um item oferecido pelo painel; não executa nada.';
