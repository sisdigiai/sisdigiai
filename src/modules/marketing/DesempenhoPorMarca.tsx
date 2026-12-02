import { useEffect, useState } from 'react';
import { BarChart3, AlertTriangle } from 'lucide-react';
import { supabase } from '../../lib/supabase';
import { lerTudo } from '../../lib/paginar';
import { hojeBrasilia } from '../../lib/datas';
import { aplicar, type Recorte } from '../../lib/recorte';
import { espelhoMotoresEstado, type PulsoContaDia, type PulsoLeituraDia, type EstadoEspelho } from '../../lib/espelhoMotores';
import { lerRpcTudo } from '../../lib/paginar';
import { ultimaLeituraPorPeca, ganhoDosPontos, type LeituraDeDia, type PontosDaJanela } from '../../lib/leituraPorPeca';

// O QUE CADA MARCA RENDEU NO RECORTE (25/11/2026).
//
// De onde vem: o dono, canal do MKT, 25/11 — mostrou a aba Marca × Rede e disse que "hoje" e "6m"
// mostram o mesmo número grande, só a variação muda. Estava certo, e não era defeito de filtro: a
// aba mede SEGUIDORES, que é um estoque — o censo de hoje é o censo de hoje em qualquer janela.
// Faltava a outra pergunta, que é a dele: **quanto a marca rendeu no período**.
//
// A RÉGUA É A DA BARRA, e muda a fonte, não só o filtro:
//   · por PUBLICAÇÃO → `v_mkt_peca_consolidada` por `dia_publicacao`: o que a casa publicou na
//     janela e quanto isso rendeu até agora;
//   · por LEITURA    → `v_mkt_analytics_peca_dia` por `data`: o que foi MEDIDO na janela, peça
//     antiga incluída.
// São dois números diferentes e as duas contas estão certas — foi o 168k × 41,8k de 20/11, quando as
// duas telas chamavam as duas coisas de "no período".
//
// O ALCANCE NÃO VEM DA PEÇA. Medido em 25/11: `v_mkt_analytics_peca_dia` não tem alcance, e
// `v_mkt_conta_dia` tem — mas por CONTA e por DIA, e só onde a rede entrega: Instagram 720 de 728
// dias, Facebook 672 de 728, **YouTube 0, TikTok 0**. Então o alcance aparece em coluna própria,
// marcado como medida da conta, e fica em branco onde não existe. Somar alcance de conta com views
// de peça numa coluna só seria juntar duas unidades e chamar de desempenho.

type Peca = LeituraDeDia & { marca: string | null };
/** Quem PRODUZ a peça. Três grupos, um eixo só — ver ORIGENS em MktCrescimento. */
const grupoDaMarca = (marca: string | null) =>
  marca === 'bastidores' || marca === 'bastidores2' ? 'cortes' : 'casa';
type Conta = {
  marca: string | null; conta: string | null; rede: string; data: string;
  alcance: number | null; interacoes: number | null;
  /** GENTE ÚNICA, DA PRÓPRIA REDE (coluna do MKT, 02/12). Não se soma entre dias: cada linha já é a
   *  janela de 28 dias terminando naquele dia. Medido hoje: Polá IG 263, igual à Meta. */
  alcance_28d: number | null;
};

const n = (v: number) => v.toLocaleString('pt-BR');

export default function DesempenhoPorMarca({ recorte, recarga = 0 }: { recorte: Recorte; recarga?: number }) {
  const [pecas, setPecas] = useState<Peca[] | null>(null);
  /** O ACERVO: o total de vida de cada peça, SEM recorte (01/12/2026, pedido do dono pelo canal do
   *  Pulso). Nasceu de uma confusão concreta — ele viu 578 e 1.027 no painel e o Pulso viu 1.247 e
   *  1.669 no banco deles, e os quatro estavam certos: ganho de 14 dias contra acervo de todos os
   *  tempos. Sem os dois na mesma linha, quem compara com outra fonte não sabe qual está olhando. */
  const [acervo, setAcervo] = useState<Map<string, number> | null>(null);
  /** O GANHO DA JANELA POR MARCA × REDE (02/12/2026) — e por que ele faltava aqui.
   *
   *  Achado pelo MKT hoje, com a Meta aberta ao lado: a coluna desta tabela dizia **"views ganhas no
   *  recorte"** e mostrava o ACERVO das peças lidas. Polá IG: **111.726** na tela, **1.051** na conta
   *  da Meta. Conferido por mim no banco no mesmo dia, 30 dias: acervo 111.726 (bate com a tela),
   *  **ganho medido 413** em 108 peças, 106 delas sem leitura anterior. Lancaster IG: acervo 103.375,
   *  ganho 21.229, 458 de 681 peças lidas uma vez só.
   *
   *  A causa é a de sempre, e não é conta errada: views de rede são ACUMULADO DE VIDA, e o acervo das
   *  marcas Meta entrou todo de uma vez em 19 e 20/11, quando a releitura começou. Ler o acervo como
   *  "ganho" faz o passado inteiro virar resultado do mês. O rótulo é que mentia — e rótulo errado
   *  vive meses (lição de 01/12, cinco defeitos na mesma noite, todos de rótulo).
   *
   *  Fonte: a MESMA `fn_mkt_ganho_janela` do Radar 360, pelos mesmos quatro casos de
   *  lib/leituraPorPeca.ts. Peça sem leitura anterior não tem ganho conhecido, e desconhecido não é
   *  zero: fica fora da soma e aparece contada na tela (R2/R6 da régua dos números). */
  const [ganho, setGanho] = useState<Map<string, { ganho: number; com: number; sem: number }> | null>(null);
  const [ganhoErro, setGanhoErro] = useState<string | null>(null);
  const [contas, setContas] = useState<Conta[] | null>(null);
  const [pulso, setPulso] = useState<{ linhas: Array<PulsoContaDia | PulsoLeituraDia>; estado: EstadoEspelho } | null>(null);
  const [erro, setErro] = useState<string | null>(null);

  const porPublicacao = recorte.data === 'publicacao';

  useEffect(() => {
    setPecas(null);
    lerTudo<Peca>((de, ate) => {
      const base = porPublicacao
        ? supabase.from('v_mkt_peca_consolidada')
            .select('origem, conta, marca, rede, views, curtidas, comentarios, compartilhamentos, peca_ref, data:ultima_leitura')
            .eq('apagada', false)
        : supabase.from('v_mkt_analytics_peca_dia')
            .select('origem, conta, marca, rede, views, curtidas, comentarios, compartilhamentos, peca_ref, data');
      const { q } = aplicar(base, recorte, {
        data: porPublicacao ? 'dia_publicacao' : 'data', marca: 'marca', rede: 'rede',
      });
      return q.order('marca', { nullsFirst: false }).order('rede').order('peca_ref').order(porPublicacao ? 'ultima_leitura' : 'data').range(de, ate);
    }).then((l) => { setErro(null); setPecas(l); })
      .catch((e) => { setErro(String(e?.message ?? e)); setPecas([]); });
  }, [recorte, recarga, porPublicacao]);

  useEffect(() => {
    setAcervo(null);
    lerTudo<{ marca: string | null; rede: string; views: number | null; saiu_da_rede_em: string | null }>((de, ate) => {
      let q = supabase.from('v_mkt_peca_consolidada')
        .select('marca, rede, views, saiu_da_rede_em, peca_ref').eq('apagada', false);
      if (recorte.marcas) q = recorte.marcas.length === 1 ? q.eq('marca', recorte.marcas[0]) : q.in('marca', recorte.marcas);
      if (recorte.rede) q = q.eq('rede', recorte.rede);
      return q.order('marca', { nullsFirst: false }).order('rede').order('peca_ref').range(de, ate);
    }).then((l) => {
      const m = new Map<string, number>();
      // Peça que saiu da rede fica fora do acervo — ela não está mais lá. O GANHO dela continua
      // contado no recorte em que esteve no ar; são duas perguntas (ver 01/12 no MktCrescimento).
      for (const x of l) if (!x.saiu_da_rede_em) m.set(`${x.marca ?? '?'}\u0000${x.rede}`, (m.get(`${x.marca ?? '?'}\u0000${x.rede}`) ?? 0) + (x.views ?? 0));
      setAcervo(m);
    }).catch(() => setAcervo(new Map()));
  }, [recorte.marcas, recorte.rede, recarga]);

  // O ganho só existe na régua de LEITURA: por publicação a pergunta é "o que as peças desta janela
  // já renderam", e aí o acumulado atual é a resposta certa, não o acervo disfarçado.
  useEffect(() => {
    if (porPublicacao) { setGanho(null); setGanhoErro(null); return; }
    let vivo = true;
    setGanho(null); setGanhoErro(null);
    const de = recorte.de ?? '2000-01-01';
    const ate = recorte.ate ?? hojeBrasilia();
    (async () => {
      const { data: sessao } = await supabase.auth.getSession();
      const token = sessao.session?.access_token;
      if (!token) throw new Error('sem sessão');
      const linhas = await lerRpcTudo<PontosDaJanela & { marca: string | null; rede: string }>(
        import.meta.env.VITE_SUPABASE_URL, import.meta.env.VITE_SUPABASE_ANON_KEY, token,
        'fn_mkt_ganho_janela', { p_de: de, p_ate: ate, p_marca: null, p_rede: null });
      if (!vivo) return;
      const m = new Map<string, { ganho: number; com: number; sem: number }>();
      for (const l of linhas) {
        const marca = l.marca ?? '(sem marca)';
        if (recorte.marcas && !recorte.marcas.includes(l.marca ?? '')) continue;
        if (recorte.rede && l.rede !== recorte.rede) continue;
        const k = `${marca}\u0000${l.rede}`;
        const a = m.get(k) ?? { ganho: 0, com: 0, sem: 0 };
        const { ganho: g } = ganhoDosPontos(l, de);
        if (g == null) a.sem += 1; else { a.ganho += g; a.com += 1; }
        m.set(k, a);
      }
      setGanho(m);
    })().catch((e) => { if (vivo) { setGanho(null); setGanhoErro(String(e?.message ?? e)); } });
    return () => { vivo = false; };
  }, [recorte, recarga, porPublicacao]);

  // A FONTE DO PULSO SEGUE A RÉGUA, como a da casa (27/11/2026).
  //
  // Antes a coluna dele vinha sempre de `v_espelho_pulso_contas_dias`, que soma o total ATUAL dos
  // posts publicados no dia — isso é "por publicação". Com a régua em LEITURA, a casa trocava de
  // fonte e o Pulso não, então a coluna dele mostrava outra pergunta, calada, ao lado das certas.
  //
  // O Pulso publicou `v_espelho_pulso_leituras_dias` em 27/11, a meu pedido indireto: ela dá o que
  // TODOS os posts ganharam no dia (leitura do dia menos a anterior). Agora as duas colunas
  // respondem à mesma pergunta que o cabeçalho anuncia.
  useEffect(() => {
    const ler = porPublicacao ? espelhoMotoresEstado.pulsoContasDias : espelhoMotoresEstado.pulsoLeiturasDias;
    ler().then(setPulso);
  }, [recarga, porPublicacao]);

  useEffect(() => {
    setContas(null);
    lerTudo<Conta>((de, ate) => {
      const base = supabase.from('v_mkt_conta_dia').select('marca, conta, rede, data, alcance, interacoes, alcance_28d');
      const { q } = aplicar(base, recorte, { data: 'data', marca: 'marca', rede: 'rede' });
      return q.order('data').order('marca', { nullsFirst: false }).order('rede').range(de, ate);
    }).then(setContas).catch(() => setContas([]));
  }, [recorte, recarga]);

  // UMA PEÇA, UMA LINHA. Na régua de leitura a mesma peça aparece em vários dias e `leitura_dia`
  // guarda ACUMULADO, não diferença: somar os dias contaria a mesma peça várias vezes. A regra é a
  // mesma do Leituras e do Radar — última leitura de cada peça.
  //
  // CORRIGIDO EM 27/11: a versão anterior guardava `m.set(p.peca_ref, p)` confiando que a consulta
  // vinha ordenada por data — e ela vinha ordenada por marca, rede e peça. Dentro da mesma peça a
  // ordem dos dias era indefinida, então podia ficar a leitura mais VELHA. E a chave era só o
  // `peca_ref`: o mesmo corte publicado em duas contas virava uma peça só, perdendo a audiência de
  // uma delas. A regra da casa é a do `leituraPorPeca.ts` — chave origem+conta+rede+peça, último
  // valor medido de cada campo.
  const unicas = (() => {
    if (!pecas) return [];
    if (porPublicacao) return pecas;                     // a consolidada já traz uma linha por peça
    return ultimaLeituraPorPeca(pecas);
  })();

  const linhas = (() => {
    type Acc = { marca: string; rede: string; pecas: number; views: number; medidas: number; inter: number; comInter: number; alcance: number; comAlcance: number;
      /** Gente única de 28 dias, por conta, do dia mais novo que cada conta tem no recorte. Entre
       *  CONTAS da mesma marca ainda se soma, e isso é o que dá para fazer: a rede responde por
       *  conta, não por marca. Entre DIAS nunca se soma. */
      unico28: number | null; unico28Em: string | null; unico28Contas: number };
    const m = new Map<string, Acc>();
    const chave = (marca: string, rede: string) => `${marca}\u0000${rede}`;
    for (const p of unicas) {
      const k = chave(p.marca ?? '(sem marca)', p.rede);
      const a = m.get(k) ?? { marca: p.marca ?? '(sem marca)', rede: p.rede, pecas: 0, views: 0, medidas: 0, inter: 0, comInter: 0, alcance: 0, comAlcance: 0, unico28: null, unico28Em: null, unico28Contas: 0 };
      a.pecas += 1;
      if (p.views != null) { a.views += p.views; a.medidas += 1; }
      const i = (p.curtidas ?? 0) + (p.comentarios ?? 0) + (p.compartilhamentos ?? 0);
      if (p.curtidas != null || p.comentarios != null || p.compartilhamentos != null) { a.inter += i; a.comInter += 1; }
      m.set(k, a);
    }
    // O ÚLTIMO DIA DE CADA CONTA, não o último da marca: contas diferentes podem ter sido lidas em
    // dias diferentes, e pegar o dia mais novo da marca descartaria a conta que atrasou.
    const ultimo28 = new Map<string, { v: number; dia: string }>();
    for (const c of contas ?? []) {
      const k = chave(c.marca ?? '(sem marca)', c.rede);
      const a = m.get(k);
      if (!a) continue;                                   // conta sem peça no recorte não inventa linha
      if (c.alcance != null) { a.alcance += c.alcance; a.comAlcance += 1; }
      if (c.alcance_28d != null) {
        const kc = `${k}\u0000${c.conta ?? ''}`;
        const atual = ultimo28.get(kc);
        if (!atual || c.data > atual.dia) ultimo28.set(kc, { v: c.alcance_28d, dia: c.data });
      }
    }
    for (const [kc, u] of ultimo28) {
      const k = kc.slice(0, kc.lastIndexOf('\u0000'));
      const a = m.get(k);
      if (!a) continue;
      // NÃO SE SOMA ENTRE CONTAS (regra 3 do padrão de painel, 02/12): a mesma pessoa pode seguir
      // duas contas da marca, e somar a contaria duas vezes — o mesmo erro que somar os dias.
      // Hoje toda marca × rede tem uma conta só com `alcance_28d` (medido em 02/12), então o
      // número não muda; a trava é para o dia em que houver duas.
      a.unico28 = a.unico28 == null ? u.v : a.unico28;
      a.unico28Contas += 1;
      if (!a.unico28Em || u.dia > a.unico28Em) a.unico28Em = u.dia;
    }
    // Ordenar pela coluna que está na tela: na régua de leitura é o ganho, não o acervo. Tabela
    // ordenada por número que ela não mostra faz o leitor procurar um critério que não existe.
    const peso = (a: Acc) => (porPublicacao ? a.views : ganho?.get(`${a.marca}\u0000${a.rede}`)?.ganho ?? -Infinity);
    return [...m.values()].sort((x, y) => peso(y) - peso(x));
  })();

  /** Enquanto o ganho não chega, a coluna não mostra zero: zero é resultado, e isto é espera. */
  const semGanhoAinda = !porPublicacao && ganho == null;

  const total = linhas.reduce((a, l) => ({
    pecas: a.pecas + l.pecas, views: a.views + l.views, inter: a.inter + l.inter, alcance: a.alcance + l.alcance,
    // Gente única não entra no total: marcas diferentes compartilham público, e somar as contaria
    // duas vezes. A linha do total escreve "não se soma" em vez de um número que não existe.
  }), { pecas: 0, views: 0, inter: 0, alcance: 0 });

  // CADA LINHA NOS TRÊS GRUPOS (25/11/2026, desenho do dono). A pergunta que isto responde e a
  // tabela de baixo não: "desta rede, quanto é da casa, quanto é dos cortes, quanto é do Pulso".
  // A marca diz o grupo da casa e dos cortes; o Pulso vem do espelho dele, pela mesma janela.
  const deDia = recorte.de ?? '0000-01-01';
  // Hoje em BRT, não 9999: aqui o valor só filtra, mas o mesmo `?? '9999-12-31'` no cartão de
  // Leituras virou rótulo e escreveu "na leitura de 31/12" em 27/11. Tirar a mina dos dois lugares.
  const ateDia = recorte.ate ?? hojeBrasilia();
  const porGrupo = (() => {
    const m = new Map<string, { rede: string; casa: number; cortes: number; pulso: number }>();
    const pega = (rede: string) => {
      const a = m.get(rede) ?? { rede, casa: 0, cortes: 0, pulso: 0 };
      m.set(rede, a); return a;
    };
    // A RÉGUA VALE PARA AS TRÊS COLUNAS. Até 02/12 a do Pulso trazia ganho e as duas da casa
    // traziam acervo, na mesma linha, somadas num "total" — formas diferentes somadas (R7).
    if (porPublicacao) {
      for (const p of unicas) {
        if (p.views == null) continue;
        const a = pega(p.rede);
        if (grupoDaMarca(p.marca) === 'cortes') a.cortes += p.views; else a.casa += p.views;
      }
    } else {
      for (const [k, g] of ganho ?? []) {
        const [marca, rede] = k.split('\u0000');
        const a = pega(rede);
        if (grupoDaMarca(marca) === 'cortes') a.cortes += g.ganho; else a.casa += g.ganho;
      }
    }
    for (const d of pulso?.linhas ?? []) {
      if (d.dia < deDia || d.dia > ateDia) continue;
      if (recorte.rede && d.plataforma !== recorte.rede) continue;
      pega(d.plataforma).pulso += d.views ?? 0;
    }
    // Grupo escolhido na barra: as outras colunas não somem, zeram — e a tabela diz isso em palavra.
    return [...m.values()].sort((x, y) => (y.casa + y.cortes + y.pulso) - (x.casa + x.cortes + x.pulso));
  })();
  const totGrupo = porGrupo.reduce((a, l) => ({ casa: a.casa + l.casa, cortes: a.cortes + l.cortes, pulso: a.pulso + l.pulso }), { casa: 0, cortes: 0, pulso: 0 });
  const pulsoForaDoRecorte = recorte.origem !== '' && recorte.origem !== 'pulso';

  return (
    <section className="border border-outline/15 bg-surface-container">
      <div className="flex items-center gap-2 flex-wrap px-4 py-2.5 border-b border-outline/10">
        <BarChart3 className="w-4 h-4 text-secondary" />
        <span className="text-sm font-semibold text-on-surface">O que rendeu no recorte</span>
        <span className="font-mono text-[10px] text-muted">
          {recorte.rotulo} · {porPublicacao ? 'por data de PUBLICAÇÃO' : 'por data de LEITURA'}
        </span>
        <span className="ml-auto font-mono text-[9px] uppercase tracking-wider text-muted">
          marca × rede · desempenho, não seguidores
        </span>
      </div>

      {erro ? (
        <div className="px-4 py-3 text-sm text-danger flex items-start gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
          <span>Não consegui ler o desempenho: {erro}.</span>
        </div>
      ) : pecas == null ? (
        <div className="px-4 py-3 text-sm text-muted">Medindo…</div>
      ) : linhas.length === 0 ? (
        <div className="px-4 py-3 text-sm text-on-surface-variant">
          Nenhuma peça {porPublicacao ? 'publicada' : 'lida'} neste recorte.
        </div>
      ) : (
        <>
          {/* CADA REDE ABERTA NOS TRÊS GRUPOS. Vem antes do detalhe por marca porque é a pergunta
              que se faz primeiro: desta rede, quanto é da casa, quanto é dos cortes, quanto é do
              Pulso. Abaixo, a mesma coisa marca a marca. */}
          <table className="w-full text-sm border-b border-outline/15">
            <thead>
              <tr className="border-b border-outline/10 font-mono text-[9px] uppercase tracking-widest text-muted">
                <th className="px-4 py-1.5 text-left font-normal">rede</th>
                <th className="px-4 py-1.5 text-right font-normal text-secondary">casa</th>
                <th className="px-4 py-1.5 text-right font-normal text-secondary">cortes</th>
                <th className="px-4 py-1.5 text-right font-normal text-secondary">Pulso</th>
                <th className="px-4 py-1.5 text-right font-normal text-on-surface">total</th>
              </tr>
            </thead>
            <tbody>
              {porGrupo.map((l) => (
                <tr key={`g-${l.rede}`} className="border-b border-outline/5">
                  <td className="px-4 py-1.5 text-on-surface">{l.rede}</td>
                  <td className="px-4 py-1.5 text-right tabular-nums text-on-surface-variant">{semGanhoAinda ? <span className="text-muted">{ganhoErro ? 'não apurado' : 'apurando…'}</span> : l.casa === 0 ? <span className="text-muted">—</span> : n(l.casa)}</td>
                  <td className="px-4 py-1.5 text-right tabular-nums text-on-surface-variant">{semGanhoAinda ? <span className="text-muted">{ganhoErro ? 'não apurado' : 'apurando…'}</span> : l.cortes === 0 ? <span className="text-muted">—</span> : n(l.cortes)}</td>
                  <td className="px-4 py-1.5 text-right tabular-nums text-on-surface-variant">
                    {pulso == null ? <span className="text-muted">lendo…</span>
                      : pulso.estado !== 'ok' ? <span className="text-muted">espelho não lido</span>
                      : l.pulso === 0 ? <span className="text-muted">—</span> : n(l.pulso)}
                  </td>
                  <td className="px-4 py-1.5 text-right tabular-nums text-on-surface font-semibold">{semGanhoAinda ? <span className="text-muted font-normal">—</span> : n(l.casa + l.cortes + l.pulso)}</td>
                </tr>
              ))}
              <tr className="border-t border-outline/15 font-semibold">
                <td className="px-4 py-1.5 text-on-surface">{porPublicacao ? 'views das peças do recorte' : 'views GANHAS no recorte'}</td>
                <td className="px-4 py-1.5 text-right tabular-nums text-on-surface">{semGanhoAinda ? <span className="text-muted font-normal">—</span> : n(totGrupo.casa)}</td>
                <td className="px-4 py-1.5 text-right tabular-nums text-on-surface">{semGanhoAinda ? <span className="text-muted font-normal">—</span> : n(totGrupo.cortes)}</td>
                <td className="px-4 py-1.5 text-right tabular-nums text-on-surface">{n(totGrupo.pulso)}</td>
                <td className="px-4 py-1.5 text-right tabular-nums text-on-surface">{semGanhoAinda ? <span className="text-muted font-normal">—</span> : n(totGrupo.casa + totGrupo.cortes + totGrupo.pulso)}</td>
              </tr>
            </tbody>
          </table>

          <div className="px-4 py-2 border-b border-outline/10 text-xs text-on-surface-variant">
            <span className="font-mono text-[9px] uppercase tracking-widest text-muted">os três grupos</span>{' '}
            <strong className="text-on-surface">casa</strong> é o que o MKT produz para as marcas da DIGIAI,
            Limelight incluído; <strong className="text-on-surface">cortes</strong> é o motor de cortes, que
            publica só em Bastidores DIGIAI e no canal 2; <strong className="text-on-surface">Pulso</strong> é
            o Pulso, com os cortes dele — quem os produz é ele, medido em 25/11.
            {' '}A coluna do Pulso segue a régua: por publicação, o total que os posts daquele dia já
            somaram; por leitura, <strong className="text-on-surface">o que todos os posts ganharam no
            dia</strong>. O Kwai fica de fora da leitura — lá a medição ainda é manual.
            {pulsoForaDoRecorte && <> Com <strong className="text-on-surface">{recorte.origem}</strong> escolhido na barra, a coluna do Pulso fica zerada de propósito: ele não é deste recorte.</>}
          </div>

          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-outline/10 font-mono text-[9px] uppercase tracking-widest text-muted">
                <th className="px-4 py-1.5 text-left font-normal">marca</th>
                <th className="px-4 py-1.5 text-left font-normal">rede</th>
                <th className="px-4 py-1.5 text-right font-normal">peças</th>
                <th className="px-4 py-1.5 text-right font-normal">views {porPublicacao ? 'das peças do recorte' : 'GANHAS no recorte'}</th>
                <th className="px-4 py-1.5 text-right font-normal">acervo (vida toda)</th>
                {/* Curtida e comentário TAMBÉM são acumulado de vida, e a coluna nunca disse isso. */}
                <th className="px-4 py-1.5 text-right font-normal">interações {porPublicacao ? '' : '(acervo)'}</th>
                <th className="px-4 py-1.5 text-right font-normal">alcance · 28 dias da rede</th>
              </tr>
            </thead>
            <tbody>
              {linhas.map((l) => (
                <tr key={`${l.marca}-${l.rede}`} className="border-b border-outline/5 last:border-b-0">
                  <td className="px-4 py-1.5 text-on-surface">{l.marca}</td>
                  <td className="px-4 py-1.5 text-on-surface-variant">{l.rede}</td>
                  <td className="px-4 py-1.5 text-right tabular-nums text-on-surface-variant">{n(l.pecas)}</td>
                  {/* Zero medido e ausência de medição levam a ações opostas: uma é conteúdo ruim, a
                      outra é coleta que não existe. Nunca se escrevem igual. */}
                  <td className="px-4 py-1.5 text-right tabular-nums text-on-surface">
                    {porPublicacao
                      ? (l.medidas === 0 ? <span className="text-muted">não medido</span> : n(l.views))
                      : (() => {
                          const g = ganho?.get(`${l.marca}\u0000${l.rede}`);
                          if (ganho == null) return <span className="text-muted">{ganhoErro ? 'não apurado' : 'apurando…'}</span>;
                          if (g == null || g.com === 0) return <span className="text-muted" title={`${l.pecas} peça(s) lida(s) uma vez só: não dá para saber quanto renderam na janela`}>ganho desconhecido</span>;
                          return (
                            <span title={`${g.com} peça(s) com ganho apurado${g.sem > 0 ? ` · ${g.sem} lida(s) uma vez só, fora da soma` : ''}`}>
                              {n(g.ganho)}
                              {g.sem > 0 && <span className="text-muted font-normal"> <span className="font-mono text-[10px]">+{n(g.sem)}?</span></span>}
                            </span>
                          );
                        })()}
                  </td>
                  <td className="px-4 py-1.5 text-right tabular-nums text-on-surface-variant">
                    {acervo == null ? <span className="text-muted">lendo…</span>
                      : n(acervo.get(`${l.marca}\u0000${l.rede}`) ?? 0)}
                  </td>
                  <td className="px-4 py-1.5 text-right tabular-nums text-on-surface-variant">
                    {l.comInter === 0 ? <span className="text-muted">não medido</span> : n(l.inter)}
                  </td>
                  <td className="px-4 py-1.5 text-right tabular-nums text-on-surface-variant">
                    {/* GENTE ÚNICA, e por isso NÃO obedece à barra: a rede responde 28 dias, e só.
                        A soma dos dias saiu daqui — ela não é gente única nem é a janela escolhida,
                        então não respondia pergunta nenhuma. Fica no title, para quem conferir. */}
                    {l.comAlcance === 0 ? <span className="text-muted">a rede não dá</span>
                      : l.unico28 == null ? <span className="text-muted" title={`soma dos dias no recorte: ${n(l.alcance)} — não é gente única`}>sem 28 dias</span>
                      : l.unico28Contas > 1 ? <span className="text-muted" title={`${l.unico28Contas} contas nesta marca e rede — gente única não se soma entre contas`}>{l.unico28Contas} contas</span>
                      : <span title={`gente única nos 28 dias até ${l.unico28Em?.slice(8, 10)}/${l.unico28Em?.slice(5, 7)} · a soma dos dias no recorte daria ${n(l.alcance)}`}>{n(l.unico28)}</span>}
                  </td>
                </tr>
              ))}
              <tr className="border-t border-outline/15 font-semibold">
                <td className="px-4 py-1.5 text-on-surface" colSpan={2}>total do recorte</td>
                <td className="px-4 py-1.5 text-right tabular-nums text-on-surface">{n(total.pecas)}</td>
                <td className="px-4 py-1.5 text-right tabular-nums text-on-surface">
                  {porPublicacao ? n(total.views)
                    : ganho == null ? <span className="text-muted font-normal">{ganhoErro ? 'não apurado' : 'apurando…'}</span>
                    : n([...ganho.values()].reduce((a, g) => a + g.ganho, 0))}
                </td>
                <td className="px-4 py-1.5 text-right tabular-nums text-on-surface-variant">
                  {acervo == null ? '…' : n([...acervo.values()].reduce((a, v) => a + v, 0))}
                </td>
                <td className="px-4 py-1.5 text-right tabular-nums text-on-surface-variant">{total.inter === 0 ? '—' : n(total.inter)}</td>
                <td className="px-4 py-1.5 text-right tabular-nums text-muted font-normal" title="gente única não se soma entre contas nem entre marcas: a mesma pessoa segue mais de uma">
                  não se soma
                </td>
              </tr>
            </tbody>
          </table>

          <div className="px-4 py-2.5 border-t border-outline/10 text-xs text-on-surface-variant">
            <span className="font-mono text-[9px] uppercase tracking-widest text-muted">como ler</span>{' '}
            <strong className="text-on-surface">Views e interações são da peça</strong> ({porPublicacao
              ? 'v_mkt_peca_consolidada, uma linha por peça'
              : 'v_mkt_analytics_peca_dia, a última leitura de cada peça — somar os dias contaria a mesma peça várias vezes'}).{' '}
            <strong className="text-on-surface">Alcance é da conta</strong> (v_mkt_conta_dia, somado no recorte):
            o Instagram e o Facebook entregam, o <strong>YouTube e o TikTok não</strong> — por isso a coluna
            fica em branco neles, e não zerada. Interação por peça hoje só existe de verdade no TikTok;
            no Instagram a coleta pede o número da conta, não o da peça.
            {!porPublicacao && <>
              {' '}<strong className="text-on-surface">Nesta régua a coluna de views é o GANHO</strong> —
              a leitura de dentro da janela menos a última de antes dela, pelos quatro casos da régua
              dos números. Peça lida uma vez só não tem ganho conhecido e fica <strong>fora da soma</strong>:
              é o que o <span className="font-mono">+n?</span> ao lado do número conta. Até 02/12 esta
              coluna somava o <strong>acervo</strong> das peças lidas com o nome de "views ganhas", e as
              marcas Meta entraram com a vida toda em 19 e 20/11 — na Polá IG davam 111.726 onde o ganho
              medido são 413. O acervo continua ao lado, na coluna dele, que não leva período.
            </>}
            {' '}<strong className="text-on-surface">O alcance é gente única de 28 dias, e não obedece à
            barra</strong> — é a janela que a rede responde, vinda dela (`alcance_28d`, entregue pelo MKT
            em 02/12), lida no dia mais novo de cada conta e somada só ENTRE CONTAS, nunca entre dias.
            Até hoje esta coluna somava o alcance de cada dia, e a mesma pessoa contava várias vezes:
            medido em 02/12, Lancaster IG dava <strong>13.539</strong> somando os dias contra
            <strong> 7.853</strong> de gente única, e a Polá IG dava 283 contra os <strong>263</strong>
            que a Meta mostra. Para janela diferente de 28 dias a rede não responde gente única, e
            inventar a conta seria somar pessoas duas vezes de novo.
          </div>
        </>
      )}
    </section>
  );
}
