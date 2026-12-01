// medir-ganho.mjs — quanto cada marca GANHOU numa janela, medido no banco e não na tela.
//
// De onde vem: o Geral, 01/12/2026, a pedido do dono — "ganho da Lancaster, da Mello e da OSI no mês,
// antes e depois dos quatro dias de releitura do Meta".
//
// POR QUE UM SCRIPT, E NÃO A TELA: a tela já responde isso, mas só com a sessão do dono no navegador.
// Para comparar duas datas e deixar o número conferível por terceiro, a conta precisa estar escrita
// num lugar que qualquer um roda de novo.
//
// POR QUE A MANAGEMENT API AQUI NÃO MENTE, sendo que em 27/11 eu disse que ela mente: ela roda como
// `postgres` e passa por cima da RLS. Para medir DESEMPENHO ou PERMISSÃO isso falseia tudo — foi a
// lição daquele dia. Para CONTAR VIEWS não falseia, porque o dono é super_admin e enxerga todas as
// marcas: o conjunto é o mesmo. A ressalva fica escrita porque a diferença importa no dia em que
// alguém reusar este script para outra pergunta.
//
// A conta é a mesma da tela (lib/leituraPorPeca.ts e a fn_mkt_ganho_janela), com os quatro casos:
//   diferença (tem leitura antes da janela) · nasceu na janela (registro real de publicação) ·
//   parcial (só desde a 1ª leitura de dentro) · desconhecido (não dá para saber, e não é zero).
//
// Uso: node scripts/medir-ganho.mjs 2026-11-01 2026-12-01

import fs from "node:fs";
import path from "node:path";

const raiz = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1")), "..");
const PROJETO = "hswyopqvnolqpmprqvzh";
const pat = fs.readFileSync(path.join(raiz, ".mcp.json"), "utf8").match(/sbp_[A-Za-z0-9]+/)?.[0];
if (!pat) { console.error("sem PAT em digiai/.mcp.json"); process.exit(2); }

const de = process.argv[2] || "2026-11-01";
const ate = process.argv[3] || new Date(Date.now() - 3 * 3600e3).toISOString().slice(0, 10);
// 4º argumento: FINGIR QUE HOJE É OUTRO DIA. Corta a medição numa data e responde a mesma pergunta
// com o que se sabia até ali. É o que permite comparar "antes e depois" sem depender de eu ter
// anotado o número no dia — o banco guarda a leitura com a data em que foi feita, então a pergunta
// de 27/11 ainda pode ser feita hoje, e a resposta é a mesma que a tela dava naquele dia.
const corte = process.argv[4] || null;

async function sql(query) {
  const r = await fetch(`https://api.supabase.com/v1/projects/${PROJETO}/database/query`, {
    method: "POST",
    headers: { Authorization: `Bearer ${pat}`, "Content-Type": "application/json" },
    body: JSON.stringify({ query }),
  });
  const t = await r.text();
  if (!r.ok) throw new Error(`HTTP ${r.status}: ${t.slice(0, 300)}`);
  return JSON.parse(t);
}

// Uma linha por peça: o acervo no fim da janela, o ponto de antes (se houver) e o de dentro.
const q = `
with janela as (select date '${de}' as de, date '${ate}' as ate),
leitura as (
  select origem, coalesce(conta,'') as conta, rede, peca_ref, marca, data, views
    from public.v_mkt_analytics_peca_dia
    ${corte ? `where data <= date '${corte}'` : ""}
),
antes as (
  select distinct on (origem, conta, rede, peca_ref) origem, conta, rede, peca_ref, views
    from leitura, janela where data < janela.de
   order by origem, conta, rede, peca_ref, data desc
),
dentro as (
  select distinct on (origem, conta, rede, peca_ref) origem, conta, rede, peca_ref, marca, views, data
    from leitura, janela where data >= janela.de and data <= janela.ate
   order by origem, conta, rede, peca_ref, data desc
),
primeira as (
  select distinct on (origem, conta, rede, peca_ref) origem, conta, rede, peca_ref, views, data
    from leitura, janela where data >= janela.de and data <= janela.ate
   order by origem, conta, rede, peca_ref, data asc
),
quantas as (
  select origem, conta, rede, peca_ref, count(*) as n
    from leitura, janela where data >= janela.de and data <= janela.ate
   group by 1,2,3,4
),
pub as (
  select origem, coalesce(conta,'') as conta, rede, peca_ref, dia_publicacao, publicacao_estimada, apagada,
         saiu_da_rede_em
    from public.v_mkt_peca_consolidada
)
select d.marca,
  count(*)                                                              as pecas_lidas,
  count(*) filter (where a.views is not null)                           as com_leitura_anterior,
  count(*) filter (where a.views is null and p.dia_publicacao >= j.de
                     and p.publicacao_estimada is false)                as nasceu_na_janela,
  count(*) filter (where a.views is null
                     and not (p.dia_publicacao >= j.de and p.publicacao_estimada is false)
                     and q.n >= 2 and pr.data <> d.data)                as parcial,
  count(*) filter (where a.views is null
                     and not (p.dia_publicacao >= j.de and p.publicacao_estimada is false)
                     and not (q.n >= 2 and pr.data <> d.data))          as desconhecidas,
  coalesce(sum(
    case when a.views is not null then d.views - a.views
         when p.dia_publicacao >= j.de and p.publicacao_estimada is false then d.views
         when q.n >= 2 and pr.data <> d.data then d.views - pr.views
         else 0 end), 0)                                                as ganho,
  -- PEÇA QUE SAIU DA REDE CONTA NO GANHO E NÃO CONTA NO ACERVO (01/12/2026, coluna nova do MKT).
  -- São duas perguntas diferentes e por isso a resposta é diferente: o story que expirou em 12/11
  -- RENDEU as views dele dentro de novembro — tirá-las faria o mês encolher depois de acabado, que é
  -- o que a R1 da régua proíbe —, mas ele não está mais no catálogo, então não é acervo de hoje.
  -- Foi assim que o número de novembro caiu 9% e voltou, em meia hora, hoje.
  coalesce(sum(d.views) filter (where p.saiu_da_rede_em is null), 0)    as acervo,
  count(*) filter (where p.saiu_da_rede_em is not null)                 as saiu_da_rede
from dentro d
  cross join janela j
  left join antes    a using (origem, conta, rede, peca_ref)
  left join primeira pr using (origem, conta, rede, peca_ref)
  left join quantas  q using (origem, conta, rede, peca_ref)
  left join pub      p using (origem, conta, rede, peca_ref)
where coalesce(p.apagada, false) = false
group by d.marca
order by ganho desc;`;

const linhas = await sql(q);
const n = (v) => Number(v ?? 0).toLocaleString("pt-BR");
// O CABEÇALHO DIZ QUANTOS DIAS A JANELA TEM — e também o corte, quando há (01/12/2026).
//
// Eu rodei `2026-11-01 2026-12-01` e chamei o resultado de "novembro" em três mensagens e no estado
// do dia. São **31 dias**, e os 1.614 views do dia 01/12 entraram num número que eu apresentei como
// do mês passado. Quem pegou foi o Limelight, **pela contagem de linhas** — no recorte deles o ganho
// daquele dia era zero, então o rótulo errado ficou invisível na manchete e só apareceu na contagem.
// Com a duração escrita, "31 dias" ao lado da palavra "novembro" salta aos olhos de quem roda.
//
// O `corte` também não aparecia, embora eu já o usasse: quem lesse a saída do "antes" não tinha como
// saber que era o "antes". Rótulo que não diz a pergunta é a R8 da régua, e eu a quebrei duas vezes
// no mesmo arquivo.
const diasDaJanela = Math.round((Date.parse(ate) - Date.parse(de)) / 864e5) + 1;
console.log(`\nGANHO POR MARCA · janela ${de} → ${ate} (${diasDaJanela} dias)${corte ? ` · COM O QUE SE SABIA ATÉ ${corte}` : ""}  (medido em ${new Date(Date.now() - 3 * 3600e3).toISOString().slice(0, 16).replace("T", " ")} BRT)\n`);
console.log("marca".padEnd(14), "ganho".padStart(10), "acervo".padStart(10), "peças".padStart(7), "c/ant".padStart(6), "nasceu".padStart(7), "parcial".padStart(8), "desconh.".padStart(9), "saiu".padStart(6));
let tg = 0, ta = 0;
for (const l of linhas) {
  tg += Number(l.ganho); ta += Number(l.acervo);
  console.log(String(l.marca ?? "?").padEnd(14), n(l.ganho).padStart(10), n(l.acervo).padStart(10),
    n(l.pecas_lidas).padStart(7), n(l.com_leitura_anterior).padStart(6), n(l.nasceu_na_janela).padStart(7),
    n(l.parcial).padStart(8), n(l.desconhecidas).padStart(9), n(l.saiu_da_rede).padStart(6));
}
console.log("TOTAL".padEnd(14), n(tg).padStart(10), n(ta).padStart(10));
console.log("\nganho = o que entrou na janela · acervo = o que essas peças já juntaram na vida (não é do período)");
console.log("desconh. = peça de antes da janela lida uma vez só: não dá para saber quanto rendeu nela, e isso NÃO é zero\n");
