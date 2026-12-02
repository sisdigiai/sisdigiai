-- 278 · A lousa só aceita marca que existe no cadastro
--
-- O DEFEITO, achado pelo Geral em 02/12/2026 e confirmado por mim no banco no mesmo dia: a Mello
-- aparecia DUAS VEZES na `v_mkt_controle_marca_rede` — `mello` e `mello óticas` —, as duas com
-- número real e diferente. Não era apelido repetido: eram dois cadastros alimentando as mesmas
-- contas, e a produção da Mello aparecia partida ao meio.
--
-- A CAUSA É ESTA PORTA. `ops.fn_lousa_gravar` gravava `lower(l->>'marca')`, texto livre. O Pulso
-- manda `pulso`, que por sorte é um código de `mkt.brands`; o Limelight manda `mello óticas`, que é
-- o NOME da marca cujo código é `mello`. Nenhum dos dois errou na entrada: a porta é que não dizia
-- o que aceita. Pedir o código ao emissor conserta hoje e volta a quebrar no próximo emissor —
-- quem garante invariante é a porta, não quem bate nela.
--
-- O DANO MEDIDO ANTES DE MEXER (view que a tela lê, 02/12):
--     antes   mello        facebook  11 publicadas/ 0 na fila · instagram 25/10 · tiktok 0/0
--             mello óticas facebook   4/ 8 · instagram 6/10 · tiktok 1/10 · youtube 1/10
--     depois  mello        facebook  11/ 8 · facebook_manual 4/1 · instagram 31/20 · tiktok 1/10
--                          youtube    1/10
-- Repare que `publicadas_7d` do Facebook NÃO muda: a view usa GREATEST entre a lousa e o Meta, não
-- soma — juntar não infla nada. O que estava errado era a FILA: a Mello dizia 0 agendadas no
-- Facebook tendo 8, e 10 no Instagram tendo 20. "Dá para continuar saindo?" respondida errado.
--
-- POR QUE GATILHO E NÃO CHAVE ESTRANGEIRA, que foi o que eu mesmo propus: a chave apontaria de
-- `ops` para `mkt.brands`, que é tabela de OUTRO domínio — e passaria a impedir o MKT de apagar uma
-- marca que tenha linha minha, sem eles terem pedido isso. O gatilho dá a mesma garantia (nem
-- insert direto pousa nome que não existe) e não põe tranca na tabela dos outros.
--
-- A VOLTA, se precisar: `update ops.lousa_peca set marca='mello óticas' where origem='limelight'
-- and marca='mello' and recebido_em <= <carimbo de hoje>` — e `drop trigger`/`create or replace`
-- da versão 246 para a porta.

begin;

-- ─────────────────────────────────────────────────────────────────────────────
-- 1. O NOME SEM ACENTO, para comparar "Mello Óticas" com "mello oticas" sem depender da extensão
--    `unaccent` (que não está instalada neste banco, conferido hoje).
create or replace function ops.fn_sem_acento(p_txt text)
returns text
language sql
immutable
set search_path = pg_temp
as $$
  select translate(lower(btrim(coalesce(p_txt, ''))),
                   'áàâãäéèêëíìîïóòôõöúùûüçñ',
                   'aaaaaeeeeiiiiooooouuuucn');
$$;

-- O CÓDIGO CANÔNICO DE UMA MARCA, num lugar só: aceita o código, aceita o nome, devolve sempre o
-- código. Quem não está no cadastro devolve nulo — e nulo aqui quer dizer "recusa", nunca "grava
-- assim mesmo". `security definer` porque a porta roda como service_role e `mkt.brands` é de outro
-- domínio; não há tenant nem PII aqui, são 9 linhas de cadastro de marca da casa.
create or replace function ops.fn_marca_codigo(p_marca text)
returns text
language sql
stable
security definer
set search_path = ops, mkt, public, pg_temp
as $$
  select b.code
    from mkt.brands b
   where ops.fn_sem_acento(b.code) = ops.fn_sem_acento(p_marca)
      or ops.fn_sem_acento(b.name) = ops.fn_sem_acento(p_marca)
   order by (ops.fn_sem_acento(b.code) = ops.fn_sem_acento(p_marca)) desc
   limit 1;
$$;

revoke all on function ops.fn_sem_acento(text) from public, anon, authenticated;
revoke all on function ops.fn_marca_codigo(text) from public, anon, authenticated;
grant execute on function ops.fn_sem_acento(text) to service_role;
grant execute on function ops.fn_marca_codigo(text) to service_role;

-- ─────────────────────────────────────────────────────────────────────────────
-- 2. O DADO. As 116 linhas do Limelight passam a levar o código. Só o Limelight grava
--    `mello óticas` (conferido em 02/12: 325 linhas `pulso` + 116 `mello óticas`, mais nada).
update ops.lousa_peca
   set marca = 'mello', atualizado_em = now()
 where origem = 'limelight' and marca = 'mello óticas';

-- ─────────────────────────────────────────────────────────────────────────────
-- 3. A TRAVA. Vale para a porta e para qualquer insert direto.
create or replace function ops.fn_lousa_marca_canonica()
returns trigger
language plpgsql
set search_path = ops, mkt, public, pg_temp
as $$
declare
  v_code text;
begin
  v_code := ops.fn_marca_codigo(new.marca);
  if v_code is null then
    raise exception 'lousa: marca %L não existe em mkt.brands — mande o código da marca (ex.: mello), não o nome',
      new.marca using errcode = '23514';
  end if;
  new.marca := v_code;
  return new;
end;
$$;

drop trigger if exists trg_lousa_marca_canonica on ops.lousa_peca;
create trigger trg_lousa_marca_canonica
  before insert or update of marca on ops.lousa_peca
  for each row execute function ops.fn_lousa_marca_canonica();

-- ─────────────────────────────────────────────────────────────────────────────
-- 4. A PORTA diz o motivo por linha, em vez de deixar o gatilho derrubar a linha com erro cru.
--    Mesma função da 246, com uma mudança: `marca` passa por `ops.fn_marca_codigo` e a linha é
--    recusada, com motivo, quando a marca não existe no cadastro.
create or replace function ops.fn_lousa_gravar(p_origem text, p_linhas jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ops, public, pg_temp
as $$
declare
  l            jsonb;
  v_campo      text;
  v_conta      text;
  v_hash       text;
  v_pub        text;
  v_marca      text;
  v_quando     timestamptz;
  v_saiu       timestamptz;
  v_apagar     boolean;
  v_por        text;
  v_link       text;
  v_apaga_link boolean;
  v_gravadas   int := 0;
  v_recebidas  int := 0;
  v_ignoradas  jsonb := '[]'::jsonb;
  v_motivo     text;
begin
  if coalesce(auth.role(), '') <> 'service_role' and session_user <> 'postgres' then
    raise exception 'fn_lousa_gravar: só a função de entrada grava aqui' using errcode = '42501';
  end if;

  if jsonb_typeof(p_linhas) <> 'array' then
    raise exception 'fn_lousa_gravar: a carga tem de ser uma lista' using errcode = '22023';
  end if;

  for l in select * from jsonb_array_elements(p_linhas) loop
    v_recebidas := v_recebidas + 1;
    v_motivo := null;

    begin
      if coalesce(l->>'origem', '') <> p_origem then
        v_motivo := format('origem %L no corpo não bate com %L do cabeçalho', l->>'origem', p_origem);
        raise exception 'recusa';
      end if;

      v_pub := coalesce(nullif(l->>'publicador', ''), p_origem);
      if v_pub <> p_origem then
        v_motivo := format('publicador %L não é a origem autenticada %L', v_pub, p_origem);
        raise exception 'recusa';
      end if;

      if coalesce(l->>'origem_ref', '') = '' then
        v_motivo := 'origem_ref vazio: sem ele a gravação não é idempotente';
        raise exception 'recusa';
      end if;

      foreach v_campo in array array['marca', 'conta', 'rede', 'tipo', 'estado'] loop
        if coalesce(l->>v_campo, '') = '' then
          v_motivo := format('%s vazio', v_campo);
          raise exception 'recusa';
        end if;
      end loop;

      -- A MARCA VIRA CÓDIGO AQUI (278, 02/12/2026). Nome conhecido é traduzido — `mello óticas`
      -- entra como `mello` — e nome desconhecido é RECUSADO com motivo, em vez de abrir uma marca
      -- nova por digitação. Foi assim que a Mello virou duas na tela do dono.
      v_marca := ops.fn_marca_codigo(l->>'marca');
      if v_marca is null then
        v_motivo := format('marca %L não existe em mkt.brands — mande o código (ex.: mello), não o nome', l->>'marca');
        raise exception 'recusa';
      end if;

      v_conta := lower(btrim(ltrim(l->>'conta', '@')));
      v_hash  := nullif(lower(btrim(regexp_replace(coalesce(l->>'arquivo_hash', ''), '^sha256:', ''))), '');
      if v_hash is not null and v_hash !~ '^[0-9a-f]{64}$' then
        v_motivo := 'arquivo_hash não é hex de 64 depois de tirar o prefixo';
        raise exception 'recusa';
      end if;

      v_quando := nullif(l->>'quando', '')::timestamptz;

      -- Hora real: ausente mantém, nulo explícito apaga, valor grava (regra da 242/246).
      v_saiu := null;
      v_apagar := false;
      if l ? 'saiu_em' and (l->>'saiu_em') is null then
        v_apagar := true;
      elsif nullif(btrim(coalesce(l->>'saiu_em', '')), '') is not null then
        if lower(l->>'estado') <> 'publicado' then
          v_ignoradas := v_ignoradas || jsonb_build_object(
            'origem_ref', l->>'origem_ref',
            'aviso', format('saiu_em ignorado: estado é %L, não publicado', l->>'estado'));
        else
          begin
            v_saiu := (l->>'saiu_em')::timestamptz;
          exception when others then
            v_saiu := null;
            v_ignoradas := v_ignoradas || jsonb_build_object(
              'origem_ref', l->>'origem_ref',
              'aviso', format('saiu_em %L não é data que eu consiga ler', l->>'saiu_em'));
          end;
        end if;
      end if;

      -- O link segue a mesma regra da hora real (246).
      v_link := nullif(btrim(coalesce(l->>'link', '')), '');
      v_apaga_link := (l ? 'link' and (l->>'link') is null);

      v_por := lower(nullif(btrim(coalesce(l->>'saiu_por', '')), ''));
      if v_por is not null and v_por not in ('motor', 'mao') then
        v_ignoradas := v_ignoradas || jsonb_build_object(
          'origem_ref', l->>'origem_ref',
          'aviso', format('saiu_por %L ignorado: só vale motor ou mao', v_por));
        v_por := null;
      end if;

      insert into ops.lousa_peca as t
        (origem, publicador, origem_ref, marca, marca_nome, accent_hex, conta, conta_nome,
         rede, tipo, quando, estado, arquivo_hash, link, erro, titulo, saiu_em, saiu_por)
      values
        (p_origem, v_pub, l->>'origem_ref', v_marca, l->>'marca_nome', l->>'accent_hex',
         v_conta, l->>'conta_nome', lower(l->>'rede'), lower(l->>'tipo'), v_quando, lower(l->>'estado'),
         v_hash, v_link, l->>'erro', l->>'titulo', v_saiu, v_por)
      on conflict (origem, publicador, origem_ref) do update set
        marca = excluded.marca, marca_nome = excluded.marca_nome, accent_hex = excluded.accent_hex,
        conta = excluded.conta, conta_nome = excluded.conta_nome, rede = excluded.rede,
        tipo = excluded.tipo, quando = excluded.quando, estado = excluded.estado,
        arquivo_hash = excluded.arquivo_hash, erro = excluded.erro,
        link = case when v_apaga_link then null else coalesce(excluded.link, t.link) end,
        titulo = excluded.titulo, atualizado_em = now(),
        saiu_em = case when v_apagar then null else coalesce(excluded.saiu_em, t.saiu_em) end,
        saiu_por = coalesce(excluded.saiu_por, t.saiu_por);

      v_gravadas := v_gravadas + 1;

    exception when others then
      v_ignoradas := v_ignoradas || jsonb_build_object(
        'origem_ref', l->>'origem_ref',
        'motivo', coalesce(v_motivo, sqlerrm));
    end;
  end loop;

  return jsonb_build_object('recebidas', v_recebidas, 'gravadas', v_gravadas, 'ignoradas', v_ignoradas);
end;
$$;

revoke all on function ops.fn_lousa_gravar(text, jsonb) from public, anon, authenticated;
grant execute on function ops.fn_lousa_gravar(text, jsonb) to service_role;

commit;
