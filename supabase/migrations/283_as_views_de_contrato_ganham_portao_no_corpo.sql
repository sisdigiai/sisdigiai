-- 283 — As views comerciais ganham portão no corpo
-- "pode mexer nas 20 views, autorizo" — dono, 03/12/2026, no canal do app digiai.
--
-- ═══════════════════════════════════════════════════════════════════════════════════════
-- §0 — O QUE EU TINHA DITO AO DONO, E O QUE A MEDIÇÃO MOSTROU
-- ═══════════════════════════════════════════════════════════════════════════════════════
-- Eu reportei "20 views de public liberadas para authenticated sem security_invoker, logo
-- qualquer login alcança o conteúdo delas", e nomeei v_mkt_usuarios como a pior.
--
-- Medido antes de mexer, e corrige o que eu disse: das 20, **quatro já têm portão no corpo**,
-- que é o que a R-043 exige de view definer — e v_mkt_usuarios é uma delas:
--
--     v_mkt_usuarios ........... where mkt.is_admin()
--     v_mkt_ai_custo ........... where mkt.is_admin()
--     v_mkt_credenciais_saude .. where mkt.is_admin()
--     v_ops_empresas_especie ... where public.is_staff()
--
-- Definer com filtro explícito é exatamente o padrão da casa. Não são buraco; ficam como estão.
-- Sobram 16 sem portão nenhum, e é sobre elas que esta migration age — em parte.
--
-- ═══════════════════════════════════════════════════════════════════════════════════════
-- §1 — POR QUE PORTÃO NO CORPO, E NÃO security_invoker
-- ═══════════════════════════════════════════════════════════════════════════════════════
-- Invoker seria o conserto preferido (R-043: view nova nasce invoker). Não cabe nestas cinco:
-- com invoker, quem lê precisa de SELECT **na tabela de baixo**, e estas não dão:
--
--     ops.meeting_sessions ... sem grant a authenticated
--     ops.playbooks .......... sem grant
--     ops.proposals .......... sem grant
--     mkt.ai_usage ........... sem grant   (dentro de v_mkt_espelho)
--
-- View invoker sobre tabela sem grant não devolve zero linhas: devolve "permission denied",
-- que é erro de tela. O MKT já tinha chegado nisto em 06/09 (migration 20260906_05 deles) e
-- deixou as dele definer de propósito, travadas no corpo. Esta segue o mesmo caminho, pelo
-- mesmo motivo, e o registro fica aqui para ninguém "consertar" para invoker sem ler isto.
--
-- `v_motivos_saida` entra por outro motivo: a tabela de baixo (ops.motivos_perda) **não tem
-- RLS nenhuma**. Invoker ali não protegeria nada — o portão tem de ser no corpo.
--
-- ═══════════════════════════════════════════════════════════════════════════════════════
-- §2 — O QUE ESTA MIGRATION **NÃO** FAZ, E POR QUÊ
-- ═══════════════════════════════════════════════════════════════════════════════════════
-- Ficam de fora, de propósito, porque mexer nelas muda a tela de OUTRO app e isso se combina
-- antes (R-045), não se aplica de madrugada:
--
--   · v_telao_* (7) e v_ops_plataformas — quem lê é o **digiai_telao**. Estas até aceitariam
--     invoker (as tabelas de baixo dão grant e têm policy), mas o que o telão passa a enxergar
--     depende do papel da sessão dele. Avisar o agente do telão primeiro.
--   · v_mkt_conexoes e v_mkt_grade_redes — quem lê é o **digiai_mkt** (Dashboard e MarcasRedes),
--     e lá existem papéis 'operador' e 'vendas' que hoje veem tudo. Pôr is_admin() tira a tela
--     deles. É decisão do MKT, não minha.
--   · v_ops_servicos — não achei consumidor em nenhum app; não fecho o que não sei quem usa,
--     porque fechar calado é o mesmo defeito, do outro lado.
--
-- ═══════════════════════════════════════════════════════════════════════════════════════
-- §3 — O PORTÃO FECHA NO ERRO
-- ═══════════════════════════════════════════════════════════════════════════════════════
-- public.is_staff() e mkt.is_admin() devolvem **false** quando auth.uid() é nulo (conferido no
-- corpo das duas). Sem sessão, zero linhas — "portão que abre no erro não é portão" (R-037).
-- O dono é super_admin em iam.users e admin em mkt.app_users: para ele, nenhuma tela muda.
--
-- VOLTA: `create or replace view` com a definição sem a última condição do WHERE. As definições
-- de antes estão no espelho `Cockpit/security/espelhos/digiai/schema-completo.sql`.

-- ─────────────────────────────────────────────────────────────────────────────
-- ANTES
-- ─────────────────────────────────────────────────────────────────────────────
select c.relname as view,
       case when pg_get_viewdef(c.oid) ~* 'is_admin|is_staff' then 'tem portao' else 'SEM PORTAO' end as portao
  from pg_class c join pg_namespace n on n.oid = c.relnamespace
 where n.nspname = 'public'
   and c.relname in ('v_meeting_sessions','v_playbooks','v_proposals','v_mkt_espelho','v_motivos_saida')
 order by 1;

begin;

-- ── ops: lead, reunião e proposta. É a conversa comercial inteira — dor anotada, objeção,
--    citação do cliente, preço mensal, desconto e dias de teste. Nada disso é de qualquer login.
create or replace view public.v_meeting_sessions as
 SELECT m.id, m.lead_id, c.company AS lead_company, m.playbook_id, p.name AS playbook_name,
    m.title, m.started_at, m.ended_at, m.duration_min, m.pain_noted, m.objections_raised,
    m.outcome, m.stage_changed_to, m.next_action, m.follow_up_date, m.effectiveness, m.notes,
    m.created_at, m.updated_at, m.interest_plan, m.interest_apps, m.budget_signal, m.quotes,
    m.action_items, m.meet_url
   FROM ops.meeting_sessions m
     LEFT JOIN ops.commercial_leads c ON c.id = m.lead_id
     LEFT JOIN ops.playbooks p ON p.id = m.playbook_id
  WHERE m.deleted_at IS NULL AND public.is_staff()
  ORDER BY m.started_at DESC;

create or replace view public.v_playbooks as
 SELECT id, slug, name, product, audience, objective, duration_min, agenda, discovery,
    objections, checklist, access_info, followup, deck_url, pdf_url, notes, active,
    created_at, updated_at
   FROM ops.playbooks
  WHERE deleted_at IS NULL AND public.is_staff()
  ORDER BY created_at DESC;

create or replace view public.v_proposals as
 SELECT pr.id, pr.lead_id, c.company AS lead_company, pr.meeting_id, pr.title, pr.plan,
    pr.monthly_price, pr.discount_pct, pr.trial_days, pr.setup_note, pr.items, pr.body,
    pr.status, pr.sent_at, pr.sent_via, pr.created_at, pr.updated_at
   FROM ops.proposals pr
     LEFT JOIN ops.commercial_leads c ON c.id = pr.lead_id
  WHERE pr.deleted_at IS NULL AND public.is_staff()
  ORDER BY pr.created_at DESC;

-- Vocabulário do funil (motivo de perda e de saída). Não tem PII nem dinheiro, mas diz por
-- dentro como a casa perde cliente — e a tabela de baixo não tem RLS nenhuma.
create or replace view public.v_motivos_saida as
 SELECT chave, rotulo, ordem, tipo
   FROM ops.motivos_perda m
  WHERE ativo AND public.is_staff()
  ORDER BY tipo, ordem;

-- Espelho do MKT: contagens do motor e o **custo de IA do mês em dólar**. O padrão das irmãs
-- dela (v_mkt_ai_custo, v_mkt_credenciais_saude) é mkt.is_admin(); esta ficou de fora em 06/09.
-- WHERE sem FROM é válido: devolve zero linha para quem não é admin, em vez de uma linha.
create or replace view public.v_mkt_espelho as
 SELECT ( SELECT count(*) AS count FROM mkt.ideias) AS ideias,
    ( SELECT count(*) AS count FROM mkt.roteiros) AS roteiros,
    ( SELECT count(*) AS count FROM mkt.assets) AS assets,
    ( SELECT count(*) AS count FROM mkt.publications
       WHERE publications.published_at <= now()) AS publicacoes,
    ( SELECT count(*) AS count FROM mkt.publications
       WHERE publications.published_at >= (now() - '7 days'::interval)
         AND publications.published_at <= now()) AS publicadas_7d,
    ( SELECT max(publications.published_at) AS max FROM mkt.publications
       WHERE publications.published_at <= now()) AS ultima_publicacao,
    ( SELECT count(*) AS count FROM mkt.brands) AS marcas,
    ( SELECT round(sum(ai_usage.custo_usd), 2) AS round FROM mkt.ai_usage
       WHERE ai_usage.created_at >= date_trunc('month'::text, now())) AS custo_ia_usd_mes,
    ( SELECT count(*) AS count FROM mkt.queue
       WHERE queue.status <> ALL (ARRAY['done'::text, 'completed'::text, 'cancelled'::text,
         'failed'::text])) AS fila_aberta
  WHERE mkt.is_admin();

commit;

-- ─────────────────────────────────────────────────────────────────────────────
-- DEPOIS — as cinco têm de aparecer com portão.
-- ─────────────────────────────────────────────────────────────────────────────
select c.relname as view,
       case when pg_get_viewdef(c.oid) ~* 'is_admin|is_staff' then 'tem portao' else 'SEM PORTAO' end as portao
  from pg_class c join pg_namespace n on n.oid = c.relnamespace
 where n.nspname = 'public'
   and c.relname in ('v_meeting_sessions','v_playbooks','v_proposals','v_mkt_espelho','v_motivos_saida')
 order by 1;

-- ═══════════════════════════════════════════════════════════════════════════════════════
-- §4 — APLICADA E MEDIDA EM 03/12/2026, 23h17 BRT
-- ═══════════════════════════════════════════════════════════════════════════════════════
-- ANTES: as cinco com 'SEM PORTAO'.  DEPOIS: as cinco com 'tem portao'.
--
-- Contagem como o APP vê, pela sessão do dono no navegador (HEAD + count=exact, só número,
-- nenhuma linha lida), antes e depois — iguais, logo nenhuma tela dele mudou:
--
--     v_meeting_sessions  1 → 1     v_motivos_saida  8 → 8
--     v_playbooks         2 → 2     v_mkt_espelho    1 → 1
--     v_proposals         0 → 0
--
-- E na tela, conferido depois de aplicar: Comercial diz "Reuniões (1) · Propostas (0) ·
-- Descartados (2)", Biblioteca diz "Playbooks (2)", Marketing › Saúde leu às 23h17 com os
-- cartões do motor cheios. Nenhum erro de app no console.
--
-- O PORTÃO FECHA, provado nas quatro de ops (o filtro é WHERE comum, não policy, então o GUC
-- das claims basta para medir):
--
--     sem sessão      is_staff() = false → reuniões 0, playbooks 0, propostas 0, motivos 0
--     login de fora   is_staff() = false → reuniões 0, playbooks 0, propostas 0, motivos 0
--     o dono          is_staff() = true  → 1, 2, 0, 8
--
-- O QUE EU **NÃO** PROVEI: v_mkt_espelho. `mkt.is_admin()` chama `mkt.contexto_privilegiado()`,
-- que devolve true quando `session_user in ('postgres','supabase_admin')` — e é esse o usuário da
-- Management API. Nos três casos acima ela deu true, inclusive sem sessão: não é o portão que
-- está aberto, é a minha régua que não serve aqui. Em chamada real do PostgREST o session_user é
-- o authenticator, a saída privilegiada não dispara e sobra o `mkt.app_users ... role='admin'`.
-- Para o dono isso está provado (1 linha no navegador dele); o caso "login que não é admin do
-- MKT" só se prova com um login desses, que eu não tenho e não crio. Fica dito, não suposto.
