import { Fragment, useEffect, useMemo, useState } from 'react';
import { AlertTriangle, EyeOff } from 'lucide-react';
import { supabase } from '../../lib/supabase';
import { espelhoMotores, type PulsoContaDia, type PulsoLeituraDia } from '../../lib/espelhoMotores';
import { corDaRede } from '../../lib/redes';
import type { Recorte } from '../../lib/recorte';

// A FAIXA E A GRADE DO PADRÃO DE PAINEL (03/12/2026, "pode montar" do dono no canal do app).
//
// Padrão: `Cockpit/design_system/padrao-painel.md`, seções 1 e 3. O que ele manda e está aqui:
//   · faixa "toda a casa" com até 5 números do período, cada um com a FONTE escrita embaixo (regra 1);
//   · a faixa diz quem entra e quem fica de fora da soma (regra 11) — aqui o Pulso, que tem espelho
//     próprio e três canais na grade;
//   · um quadro por unidade que se compara, cada um na SUA escala (regra 5), com nome, selo de estado,
//     um número do período, mini-gráfico, linha de produção e a contagem do que está sem número;
//   · "sem número" não é zero (regra 2): o dia sem leitura quebra a linha do gráfico e é contado à parte;
//   · alcance não se soma (regra 3) — por isso o número do quadro é VIEWS, não alcance;
//   · unidade sem movimento continua na grade (seção 1), porque sumir é pior que aparecer vazia.
//
// AS DUAS FONTES NÃO LEVAM O MESMO NOME (regra 1). A casa é "a rede informa" — `v_mkt_conta_dia`, o
// número que a própria conta dá por dia. Os três canais do Pulso são "as peças somaram" — o espelho
// deles entrega o ganho das peças por dia, não a conta. São duas perguntas; na tela elas se chamam
// coisas diferentes e nunca entram na mesma soma.

type ContaDia = {
  marca: string; conta: string; rede: string; data: string;
  views: number | null; interacoes: number | null; seguidores: number | null; lido_em: string | null;
};
type Controle = {
  marca: string; rede: string; publicadas_7d: number; na_fila: number;
  falhou_hoje: boolean | null; dias_sem_sair: number | null;
};
type Estoque = {
  marca: string; marca_nome: string | null; dias_de_estoque: number | null; na_fila: number;
  publicadas_7d: number; tem_movimento: boolean | null;
};

const n = (v: number | null | undefined) =>
  v == null ? '—' : v.toLocaleString('pt-BR');

/** Nome de marca que o banco guarda em código. O nome bonito vem do estoque quando existe. */
const NOME_CURTO: Record<string, string> = {
  bastidores: 'Bastidores', bastidores2: 'Bastidores 2', polapetit: 'Polá Petit',
  osi: 'OSI', digiai: 'DIGIAI', pessoal: 'Pessoal', mello: 'Mello', lancaster: 'Lancaster',
};
const rotuloCanalPulso = (m: string) => m
  .replace(/^Bastidores PULSO Histórias$/, 'Bastidores do Pulso')
  .replace(/^Cortes PULSO Histórias$/, 'Cortes do Pulso')
  .replace(/^PULSO Histórias$/, 'Canal principal');

/** Mini-gráfico que QUEBRA no dia sem número, em vez de descer a zero (regra 2). */
function Linha({ serie, cor }: { serie: Array<number | null>; cor: string }) {
  const w = 104, h = 28;
  const nums = serie.filter((v): v is number => v != null);
  if (nums.length < 2) {
    return <div className="h-[28px] flex items-center font-mono text-[9px] uppercase tracking-wider text-muted">
      sem série
    </div>;
  }
  const max = Math.max(...nums), min = Math.min(...nums), span = max - min || 1;
  const x = (i: number) => (i / (serie.length - 1)) * (w - 4) + 2;
  const y = (v: number) => h - 3 - ((v - min) / span) * (h - 6);
  const trechos: string[][] = [];
  serie.forEach((v, i) => {
    if (v == null) { trechos.push([]); return; }
    if (!trechos.length) trechos.push([]);
    trechos[trechos.length - 1].push(`${x(i).toFixed(1)},${y(v).toFixed(1)}`);
  });
  return (
    <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} aria-hidden className="shrink-0">
      {trechos.filter((t) => t.length > 1).map((t, i) => (
        <polyline key={i} points={t.join(' ')} fill="none" stroke={cor} strokeWidth="1.5" />
      ))}
      {trechos.filter((t) => t.length === 1).map((t, i) => (
        <circle key={`p${i}`} cx={Number(t[0].split(',')[0])} cy={Number(t[0].split(',')[1])} r="1.6" fill={cor} />
      ))}
    </svg>
  );
}

function Selo({ tom, children }: { tom: 'ruim' | 'atencao' | 'ok' | 'mudo'; children: React.ReactNode }) {
  const cor = tom === 'ruim' ? 'text-danger' : tom === 'atencao' ? 'text-warning'
    : tom === 'ok' ? 'text-success' : 'text-muted';
  return (
    <span className={`font-mono text-[9px] uppercase tracking-wider ${cor} whitespace-nowrap`}>
      {children}
    </span>
  );
}

type Quadro = {
  chave: string; nome: string; fonte: 'rede' | 'pecas';
  views: number | null; serie: Array<number | null>; diasSemNumero: number;
  saiu7d: number | null; naFila: number | null; folego: number | null;
  falhouHoje: boolean; diasSemSair: number | null; redes: string[];
  ultimaLeitura: string | null;
};

export default function Panorama({ recorte, recarga = 0 }: { recorte: Recorte; recarga?: number }) {
  const [casa, setCasa] = useState<ContaDia[] | null>(null);
  const [controle, setControle] = useState<Controle[] | null>(null);
  const [estoque, setEstoque] = useState<Estoque[] | null>(null);
  const [pulsoLeituras, setPulsoLeituras] = useState<PulsoLeituraDia[] | null>(null);
  const [pulsoPubs, setPulsoPubs] = useState<PulsoContaDia[] | null>(null);
  const [erro, setErro] = useState<string | null>(null);

  useEffect(() => {
    let vivo = true;
    (async () => {
      let q = supabase.from('v_mkt_conta_dia')
        .select('marca, conta, rede, data, views, interacoes, seguidores, lido_em');
      if (recorte.de) q = q.gte('data', recorte.de);
      if (recorte.ate) q = q.lte('data', recorte.ate);
      if (recorte.rede) q = q.eq('rede', recorte.rede);
      const [c, ct, es] = await Promise.all([
        q,
        supabase.from('v_mkt_controle_marca_rede')
          .select('marca, rede, publicadas_7d, na_fila, falhou_hoje, dias_sem_sair'),
        supabase.from('v_mkt_estoque_marca')
          .select('marca, marca_nome, dias_de_estoque, na_fila, publicadas_7d, tem_movimento'),
      ]);
      if (!vivo) return;
      const ruim = c.error ?? ct.error ?? es.error;
      if (ruim) { setErro(ruim.message); return; }
      setCasa((c.data ?? []) as ContaDia[]);
      setControle((ct.data ?? []) as Controle[]);
      setEstoque((es.data ?? []) as Estoque[]);
      // O Pulso só é lido quando o recorte o inclui — espelho é chamada a outro banco.
      if (recorte.origem === '' || recorte.origem === 'pulso') {
        const [lt, pb] = await Promise.all([
          espelhoMotores.pulsoLeiturasDias(), espelhoMotores.pulsoContasDias(),
        ]);
        if (!vivo) return;
        setPulsoLeituras(lt); setPulsoPubs(pb);
      } else { setPulsoLeituras([]); setPulsoPubs([]); }
    })();
    return () => { vivo = false; };
  }, [recorte.de, recorte.ate, recorte.rede, recorte.origem, recarga]);

  const dias = useMemo(() => {
    const todos = new Set<string>();
    for (const l of casa ?? []) todos.add(l.data);
    return [...todos].sort();
  }, [casa]);

  const quadros = useMemo<Quadro[]>(() => {
    if (!casa || !controle || !estoque) return [];
    const daCasa = new Map<string, Quadro>();
    const permitida = (m: string) => !recorte.marcas || recorte.marcas.includes(m);

    for (const l of casa) {
      if (!permitida(l.marca)) continue;
      const q = daCasa.get(l.marca) ?? {
        chave: l.marca, nome: NOME_CURTO[l.marca] ?? l.marca, fonte: 'rede' as const,
        views: null, serie: [], diasSemNumero: 0, saiu7d: null, naFila: null, folego: null,
        falhouHoje: false, diasSemSair: null, redes: [], ultimaLeitura: null,
      };
      if (l.views != null) q.views = (q.views ?? 0) + l.views;
      else q.diasSemNumero += 1;
      if (!q.redes.includes(l.rede)) q.redes.push(l.rede);
      if (l.lido_em && (!q.ultimaLeitura || l.lido_em > q.ultimaLeitura)) q.ultimaLeitura = l.lido_em;
      daCasa.set(l.marca, q);
    }
    // A série por dia: soma das contas daquele dia. Dia em que NENHUMA conta da marca teve número
    // fica nulo — e o gráfico quebra ali, em vez de desenhar um vale que não existiu.
    for (const [marca, q] of daCasa) {
      const porDia = new Map<string, number | null>();
      for (const d of dias) porDia.set(d, null);
      for (const l of casa) {
        if (l.marca !== marca || l.views == null) continue;
        porDia.set(l.data, (porDia.get(l.data) ?? 0) + l.views);
      }
      q.serie = dias.map((d) => porDia.get(d) ?? null);
      const doControle = controle.filter((c) => c.marca === marca && (!recorte.rede || c.rede === recorte.rede));
      if (doControle.length) {
        q.saiu7d = doControle.reduce((s, c) => s + (c.publicadas_7d ?? 0), 0);
        q.naFila = doControle.reduce((s, c) => s + (c.na_fila ?? 0), 0);
        q.falhouHoje = doControle.some((c) => c.falhou_hoje === true);
        q.diasSemSair = Math.min(...doControle.map((c) => c.dias_sem_sair ?? 999));
      }
      const est = estoque.find((e) => e.marca === marca);
      if (est) {
        q.folego = est.dias_de_estoque;
        if (est.marca_nome) q.nome = est.marca_nome;
        if (q.naFila == null) q.naFila = est.na_fila;
      }
    }

    // Os três canais do Pulso, da fonte deles, com o nome da fonte dito no quadro.
    const doPulso = new Map<string, Quadro>();
    if (recorte.origem === '' || recorte.origem === 'pulso') {
      const dentro = (d: string) => (!recorte.de || d >= recorte.de) && (!recorte.ate || d <= recorte.ate);
      const diasPulso = [...new Set((pulsoLeituras ?? []).filter((l) => dentro(l.dia)).map((l) => l.dia))].sort();
      for (const l of pulsoLeituras ?? []) {
        if (!dentro(l.dia)) continue;
        if (recorte.rede && l.plataforma !== recorte.rede) continue;
        if (recorte.marcas && !recorte.marcas.includes(l.marca)) continue;
        const q = doPulso.get(l.marca) ?? {
          chave: `pulso:${l.marca}`, nome: rotuloCanalPulso(l.marca), fonte: 'pecas' as const,
          views: null, serie: [], diasSemNumero: 0, saiu7d: null, naFila: null, folego: null,
          falhouHoje: false, diasSemSair: null, redes: [], ultimaLeitura: null,
        };
        if (l.views != null) q.views = (q.views ?? 0) + l.views;
        if (!q.redes.includes(l.plataforma)) q.redes.push(l.plataforma);
        doPulso.set(l.marca, q);
      }
      for (const [marca, q] of doPulso) {
        const porDia = new Map<string, number | null>();
        for (const d of diasPulso) porDia.set(d, null);
        for (const l of pulsoLeituras ?? []) {
          if (l.marca !== marca || !dentro(l.dia) || l.views == null) continue;
          if (recorte.rede && l.plataforma !== recorte.rede) continue;
          porDia.set(l.dia, (porDia.get(l.dia) ?? 0) + l.views);
        }
        q.serie = diasPulso.map((d) => porDia.get(d) ?? null);
        const sete = new Date(Date.now() - 6 * 864e5).toISOString().slice(0, 10);
        q.saiu7d = (pulsoPubs ?? [])
          .filter((p) => p.marca === marca && p.dia >= sete)
          .reduce((s, p) => s + (p.publicacoes ?? 0), 0);
      }
    }
    // ORDENAR AS DUAS FONTES NUMA LISTA SÓ SERIA A REGRA 1 PELA PORTA DOS FUNDOS (visto no ar hoje,
    // 03/12): o canal principal do Pulso abriu a grade com 120.430 "as peças somaram" acima da
    // Lancaster com 56.517 "a rede informa". Os nomes estão certos em cada quadro, mas a ORDEM
    // convida a comparar, e são perguntas diferentes. A casa ordena entre si; o Pulso vem depois,
    // atrás de uma linha que diz que não se compara com o de cima.
    const porViews = (a: Quadro, b: Quadro) => (b.views ?? -1) - (a.views ?? -1);
    return [...[...daCasa.values()].sort(porViews), ...[...doPulso.values()].sort(porViews)];
  }, [casa, controle, estoque, pulsoLeituras, pulsoPubs, dias, recorte]);

  const daCasa = quadros.filter((q) => q.fonte === 'rede');
  const faixa = useMemo(() => {
    const linhas = (casa ?? []).filter((l) => !recorte.marcas || recorte.marcas.includes(l.marca));
    const views = linhas.reduce((s, l) => s + (l.views ?? 0), 0);
    const inter = linhas.reduce((s, l) => s + (l.interacoes ?? 0), 0);
    const semNumero = linhas.filter((l) => l.views == null).length;
    const contas = new Set(linhas.map((l) => `${l.marca}\u0000${l.conta}`)).size;
    // Seguidores é CENSO: não é do período, é de um dia — e por isso leva a data, nunca a janela.
    const ultimoDia = dias[dias.length - 1] ?? null;
    const seg = ultimoDia
      ? linhas.filter((l) => l.data === ultimoDia && l.seguidores != null)
        .reduce((s, l) => s + (l.seguidores ?? 0), 0)
      : null;
    const saiu7d = daCasa.reduce((s, q) => s + (q.saiu7d ?? 0), 0);
    return { views, inter, semNumero, contas, seg, ultimoDia, saiu7d };
  }, [casa, dias, daCasa, recorte.marcas]);

  if (erro) {
    return (
      <div className="border border-outline/15 bg-surface-container px-4 py-3 text-warning text-[13px]">
        <AlertTriangle className="w-4 h-4 inline mr-2" />{erro}
      </div>
    );
  }
  if (!casa) {
    return <div className="border border-outline/15 bg-surface-container px-4 py-3 text-[13px] text-muted">
      lendo…
    </div>;
  }

  const janela = recorte.rotulo;

  return (
    <div className="space-y-3">
      {/* FAIXA "TODA A CASA" — até 5 números, cada um com a fonte embaixo (regras 1 e 11). */}
      <div className="border border-outline/15 bg-surface-container">
        <div className="px-3 py-2 border-b border-outline/15 font-mono text-[10px] uppercase tracking-[0.18em] text-muted">
          Toda a casa · {janela}
        </div>
        <div className="grid grid-cols-2 md:grid-cols-5 divide-x divide-outline/10">
          {[
            { v: n(faixa.views), r: 'views no período', f: 'a rede informa · v_mkt_conta_dia' },
            {
              v: n(faixa.inter), r: 'interações no período',
              f: 'a rede informa · v_mkt_conta_dia — a mesma leitura das views, ganho do dia',
            },
            {
              v: n(faixa.saiu7d), r: 'saídas em 7 dias',
              f: 'a lousa, por marca × rede — a mesma peça em duas redes conta duas saídas',
            },
            {
              v: faixa.seg == null ? '—' : n(faixa.seg),
              r: faixa.ultimoDia ? `seguidores em ${faixa.ultimoDia.split('-').reverse().join('/')}` : 'seguidores',
              f: 'censo do dia — não é do período e não se soma entre dias',
            },
            {
              v: n(faixa.contas), r: 'contas medidas',
              f: faixa.semNumero > 0 ? `${faixa.semNumero} leituras de dia sem número` : 'nenhum dia sem número',
            },
          ].map((c) => (
            <div key={c.r} className="px-3 py-2">
              <div className="text-[22px] text-on-surface leading-none">{c.v}</div>
              <div className="text-[12px] text-secondary mt-1">{c.r}</div>
              <div className="text-[11px] text-muted mt-0.5">{c.f}</div>
            </div>
          ))}
        </div>
        <div className="px-3 py-2 border-t border-outline/15 text-[12px] text-muted">
          <span className="text-on-surface">Quem está nesta faixa:</span> as {daCasa.length} marcas da casa,
          pelo número que a própria conta dá por dia. <span className="text-on-surface">Quem fica de
          fora:</span> os três canais do <strong>Pulso</strong>, que têm espelho próprio e respondem outra
          pergunta — o ganho das peças por dia, não a conta. Eles aparecem na grade abaixo, com o nome da
          fonte no quadro, e <strong>não entram nesta soma</strong>. Número grande que muda de perímetro
          sem avisar é número errado.
        </div>
      </div>

      {/* GRADE — um quadro por unidade, cada um na sua escala (regra 5). */}
      <div className="border border-outline/15 bg-surface-container">
        <div className="px-3 py-2 border-b border-outline/15 font-mono text-[10px] uppercase tracking-[0.18em] text-muted">
          {daCasa.length} quadros da casa + {quadros.length - daCasa.length} do Pulso, que não somam
          com os de cima · cada um na sua escala · {janela}
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {quadros.map((q, i) => {
            const primeiroDoPulso = q.fonte === 'pecas' && quadros[i - 1]?.fonte === 'rede';
            const folegoRuim = q.folego != null && q.folego < 3;
            const folegoAviso = q.folego != null && q.folego >= 3 && q.folego < 7;
            const cego = q.ultimaLeitura
              ? (Date.now() - Date.parse(q.ultimaLeitura)) / 864e5 >= 3 : false;
            // "EM DIA" NÃO PODE SER O SELO DE QUEM NÃO ESTÁ PUBLICANDO (visto no ar em 03/12: a Polá
            // Petit dizia "em dia" com 0 saídas em 7 dias e 0 na fila). Fôlego mede o estoque, não o
            // movimento — marca parada tem fôlego nulo e passava limpa pelos três selos de cima.
            const parada = q.saiu7d === 0 && (q.naFila ?? 0) === 0;
            const semFila = !parada && q.naFila === 0;
            const semFolego = q.fonte === 'rede' && q.folego == null && !parada;
            const emDia = !q.falhouHoje && !folegoRuim && !folegoAviso && !cego
              && !parada && !semFila && !semFolego && q.views != null;
            // UM TRAÇO FINO NÃO SEGURA A SOMA (perguntado pelo dono em 03/12 vendo a tela: "11
            // quadros, deveria estar todos somados em toda a casa, correto?"). A grade mostra duas
            // fontes; o que separa precisa estar ESCRITO no lugar da emenda, não só no rodapé.
            return (
              <Fragment key={q.chave}>
                {primeiroDoPulso && (
                  <div className="col-span-full border-t-2 border-outline/40 bg-surface-high px-3 py-1.5 text-[11px] text-muted">
                    <span className="text-on-surface">Daqui para baixo é outra fonte:</span> o espelho do
                    Pulso, que conta o ganho das peças. <strong>Não soma com os de cima</strong> nem com a
                    faixa — e por isso o Pulso não aparece lá.
                  </div>
                )}
              <div className="border-t border-l border-outline/10 px-3 py-2.5 space-y-1.5 relative">
                <div className="flex items-baseline gap-2">
                  <span className="text-on-surface text-[14px]">{q.nome}</span>
                  {q.fonte === 'pecas' && (
                    <Selo tom="mudo">pulso</Selo>
                  )}
                </div>
                <div className="flex items-center gap-1.5 flex-wrap min-h-[14px]">
                  {q.falhouHoje && <Selo tom="ruim">falha hoje</Selo>}
                  {folegoRuim && <Selo tom="ruim">fôlego {q.folego}d</Selo>}
                  {folegoAviso && <Selo tom="atencao">fôlego {q.folego}d</Selo>}
                  {cego && <Selo tom="atencao">3+ dias sem leitura</Selo>}
                  {parada && <Selo tom="atencao">parada · nada saiu nem está na fila</Selo>}
                  {semFila && <Selo tom="atencao">fila vazia</Selo>}
                  {semFolego && <Selo tom="mudo">fôlego não medido</Selo>}
                  {emDia && <Selo tom="ok">em dia</Selo>}
                  {q.views == null && <Selo tom="mudo">sem número no período</Selo>}
                </div>
                <div className="flex items-end justify-between gap-2">
                  <div>
                    <div className="text-[24px] text-on-surface leading-none">{n(q.views)}</div>
                    <div className="text-[11px] text-muted mt-1">
                      views · {q.fonte === 'rede' ? 'a rede informa' : 'as peças somaram'}
                    </div>
                  </div>
                  <Linha serie={q.serie} cor={corDaRede(q.redes.length === 1 ? q.redes[0] : '')} />
                </div>
                <div className="text-[12px] text-secondary">
                  {q.saiu7d == null ? (
                    <span className="text-muted">produção não informada</span>
                  ) : (
                    <><span className="text-on-surface">{q.saiu7d}</span> saídas em 7 dias
                      {q.naFila != null
                        ? <> · <span className="text-on-surface">{q.naFila}</span> na fila</>
                        : <span className="text-muted"> · fila não informada pelo espelho</span>}
                    </>
                  )}
                </div>
                {q.diasSemNumero > 0 && (
                  <div className="text-[11px] text-muted flex items-center gap-1">
                    <EyeOff className="w-3 h-3" />
                    {q.diasSemNumero} leitura{q.diasSemNumero > 1 ? 's' : ''} de dia sem número —
                    não contam como zero
                  </div>
                )}
              </div>
              </Fragment>
            );
          })}
        </div>
        <div className="px-3 py-2 border-t border-outline/15 text-[12px] text-muted">
          <span className="text-on-surface">"Saídas" não é "peças":</span> a lousa conta por marca ×
          rede, então a mesma peça publicada em duas redes conta duas saídas. O número de peças por
          marca é outro e vive na aba Fôlego — dois números, duas perguntas.
          <br />
          <span className="text-on-surface">Os quadros do Pulso vêm depois do traço, e de propósito:</span>{' '}
          o número deles é "as peças somaram" e o da casa é "a rede informa". Numa ordem só, o canal
          principal do Pulso abriria a grade acima da Lancaster — e as duas respondem perguntas
          diferentes. Ordenar junto seria comparar sem dizer.
          <br />
          Cada quadro tem a <span className="text-on-surface">sua própria escala</span>: gráfico cheio não
          quer dizer número grande, e a comparação entre marcas se faz pelo número, não pela altura. Marca
          sem movimento continua aqui — sumir da grade é pior que aparecer vazia. O dia sem leitura
          <span className="text-on-surface"> quebra a linha</span> em vez de descer a zero.
        </div>
      </div>
    </div>
  );
}
