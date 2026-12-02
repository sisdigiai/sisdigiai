-- 280 — a Taty entra no mapa de nome citado, com as grafias que o cliente escreve (dono, 02/12/2026)
--
-- ═════ O PEDIDO, E POR QUE ELE É UMA LINHA DE DADO E NÃO DE CÓDIGO ═════
--   O dono pediu, olhando o cartão "Menções por nome" da tela /google: "termos que incluir Taty, Tati ou
--   Tatiana, Tatiane, colocar como Taty". O mapa da 205 já foi desenhado para isso — `apelidos` é array
--   justamente porque o cliente escreve como quer. Então isto é **uma linha no mapa**, não mudança de
--   view: a view continua agrupando por `nome`, e as quatro grafias passam a cair no mesmo nome.
--
-- ═════ O QUE EU MEDI ANTES DE ESCREVER (02/12, janela da campanha, ficha da Lancaster) ═════
--   Combinando as grafias, sem contar avaliação duas vezes:
--     · 10/2026 → **4** menções (3 escrevem "Taty", 1 escreve "Tatiana"), média 5,00, nenhuma ruim;
--     · 11/2026 → **13** menções (10 "Taty", 3 "Tati"), média 5,00, nenhuma ruim.
--   "Tatiane" **não aparece nenhuma vez** até hoje; entra porque o dono listou, e porque apelido que não
--   casa com nada não custa nada. "Thaty"/"Thati" entram pelo mesmo motivo: medi, deu zero, e é a grafia
--   vizinha mais provável. Nenhuma delas é invenção sobre a pessoa — é só grafia.
--   Com a Taty no mapa, 11/2026 fica **Taty 13 · Kayllaine 4 · Thiago 2**: ela é a mais citada do mês, e
--   isso não é placar (ver o comentário da view na 205 — menção é volume de quem atendeu).
--
-- ═════ O RISCO QUE ESTA LINHA CRIA, DITO ANTES: A MARCA DA CASA SE CHAMA TATY ═════
--   "Óticas Taty Mello" contém "Taty". Um comentário que elogia a LOJA ("compro na Óticas Taty Mello há
--   anos") casaria com o apelido e seria contado como menção à PESSOA. Medido hoje: **zero** comentário
--   da janela tem "taty" ao lado de "mello" (nos dois sentidos), e a prova (e) abaixo trava nisso.
--   Por isso a linha nasce **só na marca `lancaster`**, que é onde as 17 menções estão e onde ela atende.
--   Nas fichas da **Mello** — fechadas de vez desde 28/10 — a Taty **não** entra: lá o nome da loja é o
--   nome dela, e o mapa não teria como separar elogio de loja de elogio de pessoa.
--
-- ═════ `confirmado = true`, e é a primeira linha do mapa que nasce assim ═════
--   Os três nomes da 205 nasceram `confirmado = false` porque eu só tinha medido que clientes escreveram
--   aqueles nomes. Aqui é diferente: **o dono disse qual é o nome e quais grafias são a mesma pessoa**, no
--   canal dele, hoje. Isso é exatamente o que a coluna significa. Os outros três seguem `false`, e o aviso
--   da tela continua aparecendo enquanto houver um só não confirmado.
--
-- ═════ O QUE ESTA MIGRATION NÃO FAZ ═════
--   · **Não cria cadastro de pessoa.** Vale inteiro o motivo escrito na 205: sem `iam.tenants` e sem
--     identificador, cadastro de pessoa com dado inventado é pior que nenhum. Aqui há nome e grafia.
--   · **Não mapeia os outros nomes que os clientes citam.** Medidos na janela e deixados de fora de
--     propósito, porque ninguém me disse quem é quem: Douglas 6, Junior 2, Cleberson 1, Guilherme 1 (este
--     aparece como "Dr Guilherme", e pode ser o médico parceiro, não a loja).
--   · **Não resolve o "Kaillany" de 10/2026.** Uma avaliação escreve "Kaillany", que o mapa da Kayllaine
--     não cobre (ela tem kayllaine/kayllane/kaylaine/kaylane). Pode ser a mesma pessoa ou outra, e juntar
--     duas pessoas é pior que deixar uma menção fora. Fica para o dono dizer.

begin;

do $$
begin
  if to_regclass('ops.gbp_nome_citado') is null then
    raise exception 'ops.gbp_nome_citado nao existe — a 205 nao foi aplicada';
  end if;
  if exists (select 1 from ops.gbp_nome_citado where marca='lancaster' and nome='Taty') then
    raise exception 'a Taty ja esta no mapa — a 280 ja foi aplicada?';
  end if;
  -- a premissa medida: as 17 menções da janela (4 em outubro, 13 em novembro)
  if (select count(*) from public.v_mkt_gbp_avaliacoes
       where marca='lancaster' and criada_em >= '2026-10-01'
         and comentario ~* '\y(taty|tati|tatiana|tatiane|thaty|thati)\y') <> 17 then
    raise exception 'esperava 17 avaliacoes citando alguma grafia de Taty na janela — conferir antes de gravar';
  end if;
end $$;

-- a ficha vem da própria tabela: o valor tem acento, e digitá-lo de novo é um jeito conhecido de gravar
-- U+FFFD no banco por causa do shell do Windows
insert into ops.gbp_nome_citado (nome, apelidos, marca, ficha, confirmado, obs)
select 'Taty',
       array['taty','tati','tatiana','tatiane','thaty','thati'],
       'lancaster',
       n.ficha,
       true,
       '280 (02/12): grafias dadas pelo dono (Taty/Tati/Tatiana/Tatiane) + thaty/thati por vizinhanca. '
       'Medido na janela: 4 mencoes em 10/2026 e 13 em 11/2026, media 5,00, nenhuma ruim. So em lancaster: '
       'a marca da casa se chama Taty Mello, e nas fichas da Mello o apelido pegaria elogio de LOJA.'
  from ops.gbp_nome_citado n
 where n.marca = 'lancaster'
 limit 1;

do $$
declare
  v_out int; v_nov int; v_th int; v_ka int; v_ni int; v_marca int; v_linhas int;
  v_com int; v_sem int; v_total int;
begin
  -- a) os números da view batem com o que medi antes de escrever
  select mencoes into v_out from public.v_gbp_mencoes_mes where mes='2026-10' and nome='Taty';
  select mencoes into v_nov from public.v_gbp_mencoes_mes where mes='2026-11' and nome='Taty';
  if coalesce(v_out,0) <> 4 or coalesce(v_nov,0) <> 13 then
    raise exception 'PROVA_280_FALHOU: esperava 4 em 10/2026 e 13 em 11/2026, achei % e %', v_out, v_nov;
  end if;

  -- b) a Taty NÃO rouba menção de quem já estava: a atribuição é por regex independente, e se um apelido
  --    novo tivesse casado dentro de outro nome os três de baixo mudariam
  select mencoes into v_th from public.v_gbp_mencoes_mes where mes='2026-10' and nome='Thiago';
  select mencoes into v_ka from public.v_gbp_mencoes_mes where mes='2026-10' and nome='Kayllaine';
  select mencoes into v_ni from public.v_gbp_mencoes_mes where mes='2026-10' and nome='Nicolly';
  if v_th <> 74 or v_ka <> 8 or v_ni <> 4 then
    raise exception 'PROVA_280_FALHOU: 10/2026 era 74/8/4 e virou %/%/%', v_th, v_ka, v_ni;
  end if;

  -- c) uma linha só para a Taty, e em uma marca só
  select count(*) into v_linhas from ops.gbp_nome_citado where nome='Taty';
  select count(distinct marca) into v_marca from ops.gbp_nome_citado where nome='Taty';
  if v_linhas <> 1 or v_marca <> 1 then
    raise exception 'PROVA_280_FALHOU: % linhas em % marcas para Taty', v_linhas, v_marca;
  end if;

  -- d) nada da Mello: a ficha fechada nao ganha mencao de pessoa cujo nome e o nome da loja
  if exists (select 1 from public.v_gbp_mencoes_mes where nome='Taty' and marca <> 'lancaster') then
    raise exception 'PROVA_280_FALHOU: a Taty apareceu fora da lancaster';
  end if;

  -- e) CONTROLE DA CONTAMINAÇÃO DE MARCA: nenhuma menção contada é elogio à loja "Taty Mello". Se um dia
  --    passar a ser, esta prova é o lugar onde se descobre — e aí o apelido 'taty' precisa de contexto.
  if exists (
    select 1 from public.v_mkt_gbp_avaliacoes
     where marca='lancaster' and criada_em >= '2026-10-01'
       and comentario ~* '\y(taty|tati|tatiana|tatiane|thaty|thati)\y'
       and comentario ~* 'taty\s*mello|mello\s*taty'
  ) then
    raise exception 'PROVA_280_FALHOU: menção contada cita a LOJA Taty Mello, nao a pessoa';
  end if;

  -- f) a cobertura continua fechando, e o buraco continua visível (R-043 §4-A: o controle positivo)
  select avaliacoes, com_nome, sem_nome into v_total, v_com, v_sem
    from public.v_gbp_mencoes_cobertura_mes where mes='2026-11' and marca='lancaster';
  if v_com + v_sem <> v_total then
    raise exception 'PROVA_280_FALHOU: cobertura de 11/2026 nao fecha (% + % <> %)', v_com, v_sem, v_total;
  end if;
  if v_sem = 0 then
    raise exception 'PROVA_280_FALHOU: sem_nome deu 0 em 11/2026 — o mapa nao cobre a loja inteira';
  end if;
end $$;

commit;

-- A VOLTA, escrita antes de aplicar:
--   delete from ops.gbp_nome_citado where marca='lancaster' and nome='Taty';
-- Tira a linha e a view volta a não ter Taty. Nenhuma avaliação é alterada: o mapa não escreve em
-- avaliação, só casa texto na leitura.
