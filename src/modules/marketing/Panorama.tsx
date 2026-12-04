import { Fragment, useEffect, useMemo, useState } from 'react';
import { AlertTriangle, EyeOff } from 'lucide-react';
import { supabase } from '../../lib/supabase';
import {
  espelhoMotores, type PulsoContaDia, type PulsoLeituraDia, type PulsoSegDia,
} from '../../lib/espelhoMotores';
import { corDaRede } from '../../lib/redes';
import { hojeBrasilia } from '../../lib/datas';
import type { Recorte } from '../../lib/recorte';
import DetalheQuadro from './DetalheQuadro';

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

export type ContaDia = {
  marca: string; conta: string; rede: string; data: string;
  views: number | null; interacoes: number | null; seguidores: number | null; lido_em: string | null;
  // Só a seção Audiência usa: alcance (que NÃO se soma, regra 3), visitas de perfil e o ganho de
  // seguidor por dia que a rede entrega.
  alcance: number | null; alcance_28d: number | null;
  visitas_perfil: number | null; seguidores_novos: number | null;
};
export type Controle = {
  marca: string; rede: string; publicadas_7d: number; na_fila: number;
  falhou_hoje: boolean | null; dias_sem_sair: number | null;
  // Só a seção Produção usa: "sai hoje" e "quando sai de novo".
  publicadas_hoje: number | null; proxima_saida: string | null; ultima_saida: string | null;
};
/** O NÚMERO DO DIA ABERTO, de `v_mkt_views_marca_rede_dia` (MKT, migrations 20261203_07 e _08).
 *  Existe por um motivo só: a régua da rede **não responde hoje** — ela fecha o dia no prazo dela
 *  (Meta em 1 dia, YouTube em 3), e até lá a casa aparece sem número. Esta responde, porque é ganho
 *  entre duas leituras e as leituras caem durante o dia.
 *
 *  **NÃO SE SOMA EM JANELA, E NÃO SE COMPARA COM A RÉGUA DA REDE.** Tentei as duas coisas em 03/12
 *  e as duas estavam erradas. Dia cuja leitura anterior não é da véspera vem NULO de propósito
 *  (senão o ganho de três semanas cai num dia — foram 11.948 views da Lancaster em 28/11, por um
 *  Reel sem leitura de 07/11 a 28/11), então a soma de janela é incompleta por construção: a de 30
 *  dias caiu de 31.347 para 16.781 depois do conserto deles. E a régua da rede mede outra coisa: o
 *  `views` por conta da Meta é métrica de CONTA (IG `views` total_value, FB `page_media_view`) —
 *  entra story da equipe, entra peça velha, e é uma leitura por dia fechado. Duas perguntas, não
 *  duas respostas para a mesma. */
export type PecaDia = {
  marca: string; rede: string; data: string;
  views_dia: number | null; interacoes_dia: number | null;
  pecas_lidas: number | null; pecas_com_numero: number | null;
  lido_em: string | null; parcial: boolean | null;
};

export type Estoque = {
  marca: string; marca_nome: string | null; dias_de_estoque: number | null; na_fila: number;
  publicadas_7d: number; tem_movimento: boolean | null;
  artes_prontas: number | null; ritmo_medido: number | null;
};

const n = (v: number | null | undefined) =>
  v == null ? '—' : v.toLocaleString('pt-BR');

/** AAAA-MM-DD do banco em dia/mês, sem passar por Date — `new Date('2026-12-03')` é UTC e volta um dia. */
const br = (d: string) => d.slice(8, 10) + '/' + d.slice(5, 7);

/** HHhMM em Brasília a partir do timestamptz do banco. A leitura mais nova é a resposta a
 *  "este número é de quando?" num dia que ainda não fechou. */
/** A DATA QUE EXISTE. Espelho que grava o dia em UTC manda leitura da noite com a data de amanhã
 *  (o do Pulso faz isso, conferido em 03/12). O número é bom; a data, não — e data no futuro num
 *  censo faz quem lê achar que perdeu um dia. Devolve o dia de Brasília quando a origem vem à
 *  frente, e `adiantado` diz se houve correção, para a tela poder explicar. */
const dataQueExiste = (d: string) => (d > hojeBrasilia() ? hojeBrasilia() : d);
const veioAdiantado = (d: string | null) => !!d && d > hojeBrasilia();

const hora = (iso: string) => new Date(iso).toLocaleTimeString('pt-BR', {
  timeZone: 'America/Sao_Paulo', hour: '2-digit', minute: '2-digit',
}).replace(':', 'h');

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

export type Quadro = {
  chave: string; nome: string; fonte: 'rede' | 'pecas';
  views: number | null; serie: Array<number | null>; diasSemNumero: number;
  saiu7d: number | null; naFila: number | null; folego: number | null;
  falhouHoje: boolean; diasSemSair: number | null; redes: string[];
  ultimaLeitura: string | null;
  // A FAIXA SOMA OS QUADROS, E NÃO CALCULA POR CONTA PRÓPRIA (dono, 03/12: "o kpi de cima deveria
  // somar tudo de todos os lugares, já que temos tudo separado na parte de baixo"). Enquanto a
  // faixa tinha consulta própria, ela PODIA divergir da grade sem ninguém ver; somando o que está
  // desenhado, a divergência deixa de ser possível. Por isso cada quadro carrega o seu pedaço.
  inter: number | null; seg: number | null; segDia: string | null; contas: number;
  // O MESMO defeito da faixa acontecia aqui: "61 leituras de dia sem número" juntava o prazo da
  // rede com conta que nunca dá número, e o cartão parecia falha de coleta onde falta coletor.
  semNumeroCega: number; contasCegas: number; contasAguardando: number;
  // a segunda régua: ganho das peças no mesmo recorte, com a hora da leitura mais nova.
  pecasViews: number | null; pecasInter: number | null; pecasAte: string | null;
  // leituras (conta × dia) sem número de contas que JÁ dão número — atraso de verdade.
  leiturasNoPrazo: number;
};

type Classe = 'numero' | 'cega' | 'aguardando';

/** TRÊS ESTADOS, NÃO DOIS. "Sem número" se parte em dois casos que pedem respostas opostas:
 *  - `cega`: a rede JÁ fechou um dia desta janela e esta conta não deu número nele. É buraco de
 *    medição — falta coletor, não falta tempo.
 *  - `aguardando`: todo dia desta janela ainda está aberto para a rede dela. Não há o que julgar;
 *    o número chega na coleta seguinte.
 *  Confundir os dois foi o defeito de 03/12, achado pelo MKT: com o recorte "hoje" a faixa acusava
 *  27 contas cegas (8 FB, 8 IG, 6 YT, 5 TT) e nenhuma estava — nenhuma rede havia fechado o dia
 *  (medido em `v_mkt_conta_dia`: FB/IG/TikTok fecharam 02/12, YouTube 30/11). A frase "conta cega
 *  não é conta parada", escrita três horas antes, estava certa na palavra e errada no gatilho.
 *  O corte sai do próprio dado — o último dia COM número de cada rede —, então acompanha sozinho
 *  qualquer mudança de prazo da rede, sem data chumbada. */
function fechouPorRede(linhas: ContaDia[]) {
  const fechou = new Map<string, string>();
  for (const l of linhas) {
    if (l.views == null) continue;
    const a = fechou.get(l.rede);
    if (!a || l.data > a) fechou.set(l.rede, l.data);
  }
  return fechou;
}

/** `fechou` vem de fora de propósito: é o prazo da CASA inteira, nunca o da marca sozinha. */
function classificar(linhas: ContaDia[], fechou: Map<string, string>) {
  const grupos = new Map<string, { rede: string; temNumero: boolean; dias: string[] }>();
  for (const l of linhas) {
    const k = `${l.marca}\u0000${l.conta}\u0000${l.rede}`;
    const g = grupos.get(k) ?? { rede: l.rede, temNumero: false, dias: [] };
    if (l.views != null) g.temNumero = true;
    g.dias.push(l.data);
    grupos.set(k, g);
  }
  const classe = new Map<string, Classe>();
  for (const [k, g] of grupos) {
    const ate = fechou.get(g.rede);
    classe.set(k, g.temNumero ? 'numero'
      : ate != null && g.dias.some((d) => d <= ate) ? 'cega'
      : 'aguardando');
  }
  const conta = (c: Classe) => [...classe.values()].filter((v) => v === c).length;
  const porRede = (c: Classe) => {
    const m = new Map<string, number>();
    for (const [k, g] of grupos) {
      if (classe.get(k) === c) m.set(g.rede, (m.get(g.rede) ?? 0) + 1);
    }
    return [...m.entries()].sort((a, b) => b[1] - a[1]);
  };
  return {
    classe, fechou,
    contas: grupos.size,
    comNumero: conta('numero'), cegas: conta('cega'), aguardando: conta('aguardando'),
    cegasPorRede: porRede('cega'), aguardandoPorRede: porRede('aguardando'),
    fechouAte: [...fechou.entries()].sort(),
  };
}

export default function Panorama({ recorte, recarga = 0 }: { recorte: Recorte; recarga?: number }) {
  const [casa, setCasa] = useState<ContaDia[] | null>(null);
  const [controle, setControle] = useState<Controle[] | null>(null);
  const [estoque, setEstoque] = useState<Estoque[] | null>(null);
  const [pulsoLeituras, setPulsoLeituras] = useState<PulsoLeituraDia[] | null>(null);
  const [pulsoPubs, setPulsoPubs] = useState<PulsoContaDia[] | null>(null);
  const [pulsoSeg, setPulsoSeg] = useState<PulsoSegDia[] | null>(null);
  // A FILA DO PULSO NÃO VEM DO ESPELHO DELE, VEM DA LOUSA DA CASA (Geral, 03/12 19h36): o quadro
  // "Bastidores do Pulso" dizia "parada" com 39 peças agendadas/planejadas, porque o espelho não
  // publica fila e `naFila` ficava nulo. `v_lousa` separa por CONTA, e os handles do espelho são os
  // mesmos da lousa (conferido 03/12) — então o casamento é por conta, nunca por nome de marca.
  const [filaPulso, setFilaPulso] = useState<Array<{ conta: string | null; rede: string | null }> | null>(null);
  const [pecasCasa, setPecasCasa] = useState<PecaDia[] | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  // O detalhe abre ao clicar num quadro (padrão de painel, seção 1). Guarda a CHAVE, não o objeto:
  // os quadros são recalculados a cada recorte e um objeto guardado ficaria velho em silêncio.
  const [aberto, setAberto] = useState<string | null>(null);

  useEffect(() => {
    let vivo = true;
    (async () => {
      let q = supabase.from('v_mkt_conta_dia')
        .select('marca, conta, rede, data, views, interacoes, seguidores, lido_em, alcance, alcance_28d, visitas_perfil, seguidores_novos');
      if (recorte.de) q = q.gte('data', recorte.de);
      if (recorte.ate) q = q.lte('data', recorte.ate);
      if (recorte.rede) q = q.eq('rede', recorte.rede);
      // SÓ O DIA DE HOJE, sempre — não a janela. A soma de janela desta régua é incompleta por
      // construção (ver o comentário de `PecaDia`), então pedir a janela seria pedir um número que
      // não se pode mostrar. O dia de hoje é a única pergunta que ela responde inteira.
      let qp = supabase.from('v_mkt_views_marca_rede_dia')
        .select('marca, rede, data, views_dia, interacoes_dia, pecas_lidas, pecas_com_numero, lido_em, parcial')
        .eq('data', hojeBrasilia());
      if (recorte.rede) qp = qp.eq('rede', recorte.rede);
      const [c, ct, es, pc] = await Promise.all([
        q,
        supabase.from('v_mkt_controle_marca_rede')
          .select('marca, rede, publicadas_7d, na_fila, falhou_hoje, dias_sem_sair, publicadas_hoje, proxima_saida, ultima_saida'),
        supabase.from('v_mkt_estoque_marca')
          .select('marca, marca_nome, dias_de_estoque, na_fila, publicadas_7d, tem_movimento, artes_prontas, ritmo_medido'),
        qp,
      ]);
      if (!vivo) return;
      const ruim = c.error ?? ct.error ?? es.error;
      if (ruim) { setErro(ruim.message); return; }
      setCasa((c.data ?? []) as ContaDia[]);
      setControle((ct.data ?? []) as Controle[]);
      setEstoque((es.data ?? []) as Estoque[]);
      // A régua das peças não derruba a página se faltar: fica vazia e a tela segue com a da rede.
      setPecasCasa(pc.error ? [] : ((pc.data ?? []) as PecaDia[]));
      // O Pulso só é lido quando o recorte o inclui — espelho é chamada a outro banco.
      if (recorte.origem === '' || recorte.origem === 'pulso') {
        const [lt, pb, sg, fl] = await Promise.all([
          espelhoMotores.pulsoLeiturasDias(), espelhoMotores.pulsoContasDias(),
          espelhoMotores.pulsoSeguidoresDias(),
          supabase.from('v_lousa').select('conta, rede').eq('marca', 'pulso')
            .in('estado', ['agendado', 'planejado']),
        ]);
        if (!vivo) return;
        setPulsoLeituras(lt); setPulsoPubs(pb); setPulsoSeg(sg);
        setFilaPulso(fl.error ? [] : (fl.data ?? []));
      } else { setPulsoLeituras([]); setPulsoPubs([]); setPulsoSeg([]); setFilaPulso([]); }
    })();
    return () => { vivo = false; };
  }, [recorte.de, recorte.ate, recorte.rede, recorte.origem, recarga]);

  const dias = useMemo(() => {
    const todos = new Set<string>();
    for (const l of casa ?? []) todos.add(l.data);
    return [...todos].sort();
  }, [casa]);

  // A janela do Pulso é a dele: o espelho tem dias que a casa não tem, e vice-versa. Fica aqui
  // fora porque a grade e o detalhe precisam desenhar a MESMA janela.
  const diasPulso = useMemo(() => {
    const dentro = (d: string) => (!recorte.de || d >= recorte.de) && (!recorte.ate || d <= recorte.ate);
    return [...new Set((pulsoLeituras ?? []).filter((l) => dentro(l.dia)).map((l) => l.dia))].sort();
  }, [pulsoLeituras, recorte.de, recorte.ate]);

      const quadros = useMemo<Quadro[]>(() => {
    if (!casa || !controle || !estoque) return [];
    const daCasa = new Map<string, Quadro>();
    const permitida = (m: string) => !recorte.marcas || recorte.marcas.includes(m);
    const fechouDaCasa = fechouPorRede(casa.filter((l) => permitida(l.marca)));

    for (const l of casa) {
      if (!permitida(l.marca)) continue;
      const q = daCasa.get(l.marca) ?? {
        chave: l.marca, nome: NOME_CURTO[l.marca] ?? l.marca, fonte: 'rede' as const,
        views: null, serie: [], diasSemNumero: 0, saiu7d: null, naFila: null, folego: null,
        falhouHoje: false, diasSemSair: null, redes: [], ultimaLeitura: null,
        inter: null, seg: null, segDia: null, contas: 0, semNumeroCega: 0, contasCegas: 0,
        contasAguardando: 0, leiturasNoPrazo: 0,
        pecasViews: null, pecasInter: null, pecasAte: null,
      };
      if (l.views != null) q.views = (q.views ?? 0) + l.views;
      else q.diasSemNumero += 1;
      if (l.interacoes != null) q.inter = (q.inter ?? 0) + l.interacoes;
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
      // Seguidores é CENSO: vale o ÚLTIMO dia em que esta marca teve leitura de seguidor, não a
      // soma da janela. Marca cuja leitura parou mostra o censo do dia em que parou, com a data.
      const comSeg = casa.filter((l) => l.marca === marca && l.seguidores != null);
      q.segDia = comSeg.length ? comSeg.map((l) => l.data).sort().slice(-1)[0] : null;
      if (q.segDia) {
        q.seg = comSeg.filter((l) => l.data === q.segDia)
          .reduce((t, l) => t + (l.seguidores ?? 0), 0);
      }
      const daMarca = casa.filter((l) => l.marca === marca);
      const cl = classificar(daMarca, fechouDaCasa);
      q.contas = cl.contas;
      q.contasCegas = cl.cegas;
      q.contasAguardando = cl.aguardando;
      const cls = (l: ContaDia) => cl.classe.get(`${l.marca}\u0000${l.conta}\u0000${l.rede}`);
      q.semNumeroCega = daMarca.filter((l) => cls(l) === 'cega').length;
      q.leiturasNoPrazo = daMarca.filter((l) => l.views == null && cls(l) === 'numero').length;
      const pecasDaMarca = (pecasCasa ?? []).filter(
        (x) => x.marca === marca && (!recorte.rede || x.rede === recorte.rede));
      if (pecasDaMarca.length) {
        const soma = (f: (x: PecaDia) => number | null) => {
          const v = pecasDaMarca.map(f).filter((n_): n_ is number => n_ != null);
          return v.length ? v.reduce((t, n_) => t + n_, 0) : null;
        };
        q.pecasViews = soma((x) => x.views_dia);
        q.pecasInter = soma((x) => x.interacoes_dia);
        q.pecasAte = pecasDaMarca.map((x) => x.lido_em).filter((d): d is string => !!d)
          .sort().slice(-1)[0] ?? null;
      }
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
      for (const l of pulsoLeituras ?? []) {
        if (!dentro(l.dia)) continue;
        if (recorte.rede && l.plataforma !== recorte.rede) continue;
        if (recorte.marcas && !recorte.marcas.includes(l.marca)) continue;
        const q = doPulso.get(l.marca) ?? {
          chave: `pulso:${l.marca}`, nome: rotuloCanalPulso(l.marca), fonte: 'pecas' as const,
          views: null, serie: [], diasSemNumero: 0, saiu7d: null, naFila: null, folego: null,
          falhouHoje: false, diasSemSair: null, redes: [], ultimaLeitura: null,
          inter: null, seg: null, segDia: null, contas: 0, semNumeroCega: 0, contasCegas: 0,
        contasAguardando: 0, leiturasNoPrazo: 0,
        pecasViews: null, pecasInter: null, pecasAte: null,
        };
        if (l.views != null) q.views = (q.views ?? 0) + l.views;
        q.inter = (q.inter ?? 0) + (l.likes ?? 0) + (l.comentarios ?? 0) + (l.shares ?? 0);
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
        q.contas = new Set((pulsoLeituras ?? []).filter((l) => l.marca === marca && dentro(l.dia))
          .map((l) => `${l.conta}\u0000${l.plataforma}`)).size;
        const handles = new Set((pulsoLeituras ?? []).filter((l) => l.marca === marca)
          .map((l) => l.conta));
        q.naFila = (filaPulso ?? [])
          .filter((f) => f.conta && handles.has(f.conta)
            && (!recorte.rede || f.rede === recorte.rede)).length;
        const seg = (pulsoSeg ?? []).filter((x) => x.marca === marca && x.seguidores != null);
        q.segDia = seg.length ? seg.map((x) => x.dia).sort().slice(-1)[0] : null;
        if (q.segDia) q.seg = seg.filter((x) => x.dia === q.segDia).reduce((t, x) => t + (x.seguidores ?? 0), 0);
      }
    }
    // ORDENAR AS DUAS FONTES NUMA LISTA SÓ SERIA A REGRA 1 PELA PORTA DOS FUNDOS (visto no ar hoje,
    // 03/12): o canal principal do Pulso abriu a grade com 120.430 "as peças somaram" acima da
    // Lancaster com 56.517 "a rede informa". Os nomes estão certos em cada quadro, mas a ORDEM
    // convida a comparar, e são perguntas diferentes. A casa ordena entre si; o Pulso vem depois,
    // atrás de uma linha que diz que não se compara com o de cima.
    const porViews = (a: Quadro, b: Quadro) => (b.views ?? -1) - (a.views ?? -1);
    return [...[...daCasa.values()].sort(porViews), ...[...doPulso.values()].sort(porViews)];
  }, [casa, controle, estoque, pecasCasa, pulsoLeituras, pulsoPubs, pulsoSeg, filaPulso, dias, diasPulso, recorte]);

  const daCasa = quadros.filter((q) => q.fonte === 'rede');
  const doPulso = quadros.filter((q) => q.fonte === 'pecas');

  // A FAIXA SOMA OS QUADROS (dono, 03/12: "o kpi de cima deveria somar tudo de todos os lugares, já
  // que temos tudo separado na parte de baixo"). Antes ela tinha conta própria sobre `casa` e deixava
  // o Pulso de fora: a faixa podia divergir da grade sem ninguém ver, e "toda a casa" excluía 3 dos
  // 11 quadros. Somando o que está desenhado logo abaixo, divergir deixa de ser possível — e cada
  // número diz de que pedaço veio, que é o que a regra 1 pede: a soma é uma, as réguas são duas.
  const faixa = useMemo(() => {
    const soma = (lista: Quadro[],
      campo: 'views' | 'inter' | 'saiu7d' | 'seg' | 'pecasViews' | 'pecasInter') => {
      const vals = lista.map((q) => q[campo]).filter((v): v is number => v != null);
      return vals.length ? vals.reduce((s, v) => s + v, 0) : null;
    };
    const parte = (lista: Quadro[]) => ({
      views: soma(lista, 'views'), inter: soma(lista, 'inter'),
      saiu7d: soma(lista, 'saiu7d'), seg: soma(lista, 'seg'),
      contas: lista.reduce((s, q) => s + q.contas, 0),
      segDia: lista.map((q) => q.segDia).filter((d): d is string => !!d).sort().slice(-1)[0] ?? null,
    });
    const c = parte(daCasa), p = parte(doPulso);
    const total = (a: number | null, b: number | null) =>
      a == null && b == null ? null : (a ?? 0) + (b ?? 0);

    // QUEM NÃO DÁ NÚMERO, E POR QUÊ — derivado do próprio dado, sem coluna nova e sem data chumbada.
    // Conta que NUNCA teve número na janela não está atrasada: está fora da contagem. Isso não pode
    // ficar escondido dentro de "leitura de dia sem número" junto com o atraso normal da rede, que é
    // o que fazia a tela parecer falha de coleta onde falta coletor.
    const linhas = (casa ?? []).filter((l) => !recorte.marcas || recorte.marcas.includes(l.marca));
    const cl = classificar(linhas, fechouPorRede(linhas));
    return {
      casa: c, pulso: p,
      views: total(c.views, p.views), inter: total(c.inter, p.inter),
      saiu7d: total(c.saiu7d, p.saiu7d), seg: total(c.seg, p.seg),
      contas: c.contas + p.contas,
      segDia: [c.segDia, p.segDia].filter((d): d is string => !!d).sort().slice(-1)[0] ?? null,
      // guardado CRU, sem correção, para a tela poder dizer o que a origem gravou.
      segNaOrigem: [c.segDia, p.segDia].filter((d): d is string => !!d).sort().slice(-1)[0] ?? null,
      cegas: cl.cegasPorRede, totalCegas: cl.cegas,
      aguardando: cl.aguardandoPorRede, totalAguardando: cl.aguardando,
      // QUEM É JULGÁVEL. Conta que espera a rede fechar o dia não entra nem como "dá número" nem
      // como "não dá": no denominador, ela fazia a casa parecer furada por atraso normal da rede.
      julgaveis: cl.comNumero + cl.cegas + p.contas,
      daoNumero: cl.comNumero + p.contas,
      fechouAte: cl.fechouAte,
      // SOBRA UMA PARTE SÓ? Com "hoje" a casa não fecha o dia, e o total era o Pulso inteiro
      // assinando como "toda a casa" — o `total` acima lê null como zero. O rótulo passa a dizer.
      // A RÉGUA DAS PEÇAS, da casa, somada à parte do Pulso que já usa a mesma régua. Linha
      // separada de propósito: ela responde "hoje", que a régua da rede não responde, e seria
      // falso somá-la com os números de cima.
      pecasCasaViews: soma(daCasa, 'pecasViews'), pecasCasaInter: soma(daCasa, 'pecasInter'),
      pecasAte: daCasa.map((q) => q.pecasAte).filter((d): d is string => !!d).sort().slice(-1)[0] ?? null,
      soParte: c.views == null && p.views != null ? 'o Pulso'
        : p.views == null && c.views != null ? 'a casa' : null,
    };
  }, [casa, daCasa, doPulso, recorte.marcas]);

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
  // O número do dia aberto só aparece se o recorte CONTÉM hoje. Numa janela do mês passado ele
  // seria um número verdadeiro respondendo outra pergunta — o pior tipo de número numa tela.
  const recorteTemHoje = !recorte.ate || recorte.ate >= hojeBrasilia();
  // A JANELA É SÓ O DIA ABERTO? É quando a régua da rede não tem nada a dizer (`casa.views` nulo) e
  // a das peças tem. Aí ela assume o número grande, nos dois pedaços, e a soma é de uma régua só.
  const peloDia = recorteTemHoje && faixa.casa.views == null && faixa.pecasCasaViews != null;
  const total = (a: number | null, b: number | null) =>
    a == null && b == null ? null : (a ?? 0) + (b ?? 0);

  return (
    <div className="space-y-3">
      {/* FAIXA "TODA A CASA" — 5 números, cada um TOTAL e com os seus pedaços escritos embaixo. */}
      <div className="border border-outline/15 bg-surface-container">
        <div className="px-3 py-2 border-b border-outline/15 font-mono text-[10px] uppercase tracking-[0.18em] text-muted">
          Toda a casa, inclusive o Pulso · {janela}
        </div>
        <div className="grid grid-cols-2 md:grid-cols-5 divide-x divide-outline/10">
          {[
            {
              v: n(peloDia ? total(faixa.pecasCasaViews, faixa.pulso.views) : faixa.views),
              r: peloDia
                ? `views hoje · as peças somaram${faixa.pecasAte ? ` · até ${hora(faixa.pecasAte)}` : ''}`
                : 'views no período',
              f: peloDia
                ? `${n(faixa.pecasCasaViews)} na casa + ${n(faixa.pulso.views)} no Pulso · mesma régua, por isso soma`
                : `${n(faixa.casa.views)} a rede informa + ${n(faixa.pulso.views)} as peças somaram`,
            },
            {
              v: n(peloDia ? total(faixa.pecasCasaInter, faixa.pulso.inter) : faixa.inter),
              r: peloDia
                ? 'interações hoje · as peças somaram'
                : 'interações no período',
              f: peloDia
                ? `${n(faixa.pecasCasaInter)} na casa + ${n(faixa.pulso.inter)} no Pulso · mesma régua, por isso soma`
                : `${n(faixa.casa.inter)} a rede informa + ${n(faixa.pulso.inter)} as peças somaram`,
            },
            {
              v: n(faixa.saiu7d), r: 'saídas em 7 dias',
              f: `${n(faixa.casa.saiu7d)} na lousa + ${n(faixa.pulso.saiu7d)} no espelho do Pulso`,
            },
            {
              v: faixa.seg == null ? '—' : n(faixa.seg),
              r: faixa.segDia
                ? `seguidores em ${br(dataQueExiste(faixa.segDia))}`
                : 'seguidores',
              f: `${n(faixa.casa.seg)} na casa + ${n(faixa.pulso.seg)} no Pulso · censo do dia, não se soma entre dias`,
            },
            {
              v: `${n(faixa.daoNumero)} de ${n(faixa.julgaveis)}`,
              r: 'contas que dão número',
              f: [
                faixa.totalCegas === 0
                  ? 'toda conta já julgável dá número'
                  : `${faixa.cegas.map(([rede, q]) => `${q} ${rede}`).join(' · ')} sem número por conta`,
                faixa.totalAguardando > 0
                  ? `+ ${n(faixa.totalAguardando)} esperando a rede fechar o dia`
                  : '',
              ].filter(Boolean).join(' · '),
            },
          ].map((c) => (
            <div key={c.r} className="px-3 py-2">
              <div className="text-[22px] text-on-surface leading-none">{c.v}</div>
              <div className="text-[12px] text-secondary mt-1">{c.r}</div>
              <div className="text-[11px] text-muted mt-0.5">{c.f}</div>
            </div>
          ))}
        </div>
        <div className="px-3 py-2 border-t border-outline/15 text-[12px] text-muted space-y-1">
          <div>
            <span className="text-on-surface">A soma é uma, as réguas são duas.</span> O pedaço da casa é
            "a rede informa" — o número que a própria conta dá por dia. O pedaço do Pulso é "as peças
            somaram" — o ganho das peças, do espelho dele. Medem a mesma casa com instrumentos
            diferentes, então o total é a casa inteira; o que <strong>não</strong> se faz é ler uma
            variação de um pedaço como se fosse do outro. Por isso cada número mostra as duas partes.
          </div>
          {faixa.fechouAte.length > 0 && (
            <div>
              <span className="text-on-surface">Dia aberto não é dia ruim:</span> cada rede fecha o dia no
              prazo dela — {faixa.fechouAte.map(([rede, d]) => `${rede} até ${br(d)}`).join(' · ')}. O
              número de hoje chega na coleta de amanhã; por isso o dia corrente aparece vazio.
            </div>
          )}
          {veioAdiantado(faixa.segNaOrigem) && (
            <div className="text-warning">
              <span className="text-on-surface">Data adiantada na origem:</span> o espelho do Pulso
              gravou esta leitura de seguidores com o dia <strong>{br(faixa.segNaOrigem!)}</strong>,
              que ainda não chegou — ele conta o dia em UTC, então a leitura da noite cai no dia
              seguinte de Londres. O número é a leitura mais nova e vale; a data mostrada é a de
              Brasília. Avisado ao Pulso.
            </div>
          )}
          {peloDia ? (
            <div>
              <span className="text-on-surface">Hoje os números de cima são "as peças somaram"</span>, nos
              dois pedaços — o que as peças acompanhadas ganharam desde a leitura de ontem, até a hora
              da última leitura. A régua é a mesma na casa e no Pulso, e por isso a soma vale. O que
              ela <strong>não</strong> conta: story que sumiu, e peça lida com folga de dias. A outra
              régua, "a rede informa", ainda não tem nada a dizer de hoje — ela fecha o dia no prazo
              da rede, e aí volta a ser o número de cima.
            </div>
          ) : recorteTemHoje && faixa.pecasCasaViews != null && (
            <div>
              <span className="text-on-surface">Hoje a casa já somou {n(faixa.pecasCasaViews)} views
              pelas peças</span>
              {faixa.pecasAte && `, até a leitura de ${hora(faixa.pecasAte)}`}. É outra régua, a mesma
              do Pulso: o ganho das peças acompanhadas desde a leitura de ontem. <strong>Não</strong>{' '}
              entra na soma de cima, que é "a rede informa" — e nenhuma das duas corrige a outra.
            </div>
          )}
          {faixa.totalAguardando > 0 && (
            <div>
              <span className="text-on-surface">Esperando a rede, não buraco:</span>{' '}
              {faixa.aguardando.map(([rede, q]) => `${q} de ${rede}`).join(' · ')} — todo dia desta
              janela ainda está aberto para a rede dela, então não há o que julgar. Elas não entram
              em "dá número" nem em "não dá": o número chega na coleta seguinte.
            </div>
          )}
          {faixa.totalCegas > 0 && (
            <div className="text-warning">
              <span className="text-on-surface">Buraco de medição, não atraso:</span>{' '}
              {faixa.cegas.map(([rede, q]) => `${q} conta${q > 1 ? 's' : ''} de ${rede}`).join(' e ')}{' '}
              {faixa.totalCegas > 1 ? 'não dão' : 'não dá'} número por conta em nenhum dia desta
              janela. Conta cega não é conta parada: ela publica e ninguém mede — o que sai dela
              aparece em "saídas" e nunca em "views". Enquanto estiver assim, o total acima é o que a
              casa <strong>consegue contar</strong>, não tudo que a casa fez.
            </div>
          )}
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
              <button
                type="button"
                onClick={() => setAberto(aberto === q.chave ? null : q.chave)}
                aria-expanded={aberto === q.chave}
                className={`text-left w-full border-t border-l border-outline/10 px-3 py-2.5 space-y-1.5
                  relative hover:bg-surface-high transition-colors ${
                  aberto === q.chave ? 'bg-surface-high' : ''}`}>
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
                  {q.views == null && q.pecasViews == null && (
                    <Selo tom="mudo">sem número no período</Selo>
                  )}
                </div>
                <div className="flex items-end justify-between gap-2">
                  <div>
                    {/* Enquanto a rede não fecha o dia, quem vale o 24px é o número que existe. */}
                    <div className="text-[24px] text-on-surface leading-none">
                      {n(q.views == null && q.pecasViews != null ? q.pecasViews : q.views)}
                    </div>
                    <div className="text-[11px] text-muted mt-1">
                      views · {q.views == null && q.pecasViews != null
                        ? `as peças somaram${q.pecasAte ? ` hoje, até ${hora(q.pecasAte)}` : ' hoje'}`
                        : q.fonte === 'rede' ? 'a rede informa' : 'as peças somaram'}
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
                        ? <> · <span className="text-on-surface">{q.naFila}</span> na fila
                          {q.fonte === 'pecas' && <span className="text-muted"> (lousa da casa)</span>}</>
                        : <span className="text-muted"> · fila não informada pelo espelho</span>}
                    </>
                  )}
                </div>
                {recorteTemHoje && q.pecasViews != null && (
                  <div className="text-[11px] text-secondary">
                    {q.views == null
                      ? 'a rede informa: sem número até ela fechar o dia'
                      : `hoje: ${n(q.pecasViews)} views · as peças somaram${
                        q.pecasAte ? ` · até ${hora(q.pecasAte)}` : ''}`}
                  </div>
                )}
                {q.diasSemNumero > 0 && (
                  <div className="text-[11px] text-muted flex items-start gap-1">
                    <EyeOff className="w-3 h-3 mt-0.5 shrink-0" />
                    <span>
                      {q.contasAguardando > 0 && (
                        <>{q.contasAguardando} conta{q.contasAguardando > 1 ? 's' : ''} esperando a
                          rede fechar o dia{(q.leiturasNoPrazo > 0 || q.contasCegas > 0) && ' · '}</>
                      )}
                      {q.leiturasNoPrazo > 0 && (
                        <>{q.leiturasNoPrazo} leitura{q.leiturasNoPrazo > 1 ? 's' : ''} no prazo da rede</>
                      )}
                      {q.leiturasNoPrazo > 0 && q.contasCegas > 0 && ' · '}
                      {q.contasCegas > 0 && (
                        <span className="text-warning">
                          {q.contasCegas} conta{q.contasCegas > 1 ? 's' : ''} sem número nenhum
                        </span>
                      )}
                      {' — nada disso conta como zero'}
                    </span>
                  </div>
                )}
              </button>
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

      {/* DETALHE do quadro escolhido (padrão de painel, seção 2): por ora Audiência e Confiança. */}
      {aberto && quadros.some((q) => q.chave === aberto) && (
        <DetalheQuadro
          quadro={quadros.find((q) => q.chave === aberto)!}
          casa={casa ?? []}
          pulsoLeituras={pulsoLeituras ?? []}
          recorte={recorte}
          controle={controle ?? []}
          estoque={estoque ?? []}
          dias={quadros.find((q) => q.chave === aberto)!.fonte === 'pecas' ? diasPulso : dias}
          onFechar={() => setAberto(null)}
        />
      )}
    </div>
  );
}
