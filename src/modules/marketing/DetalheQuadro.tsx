import { X } from 'lucide-react';
import { corDaRede } from '../../lib/redes';
import type { PulsoLeituraDia } from '../../lib/espelhoMotores';
import type { Recorte } from '../../lib/recorte';
import type { ContaDia, Controle, Estoque, Quadro } from './Panorama';
import SecoesPecasProducao from './SecoesPecasProducao';

// AS SEÇÕES "AUDIÊNCIA" E "CONFIANÇA" DO PADRÃO DE PAINEL (03/12/2026, "pode fazer a etapa 2" do
// dono no canal do app). Padrão: `Cockpit/design_system/padrao-painel.md`, seção 2.
//   · Audiência responde "quanto rendeu no período?", pelo número que a própria rede dá, por dia.
//   · Confiança responde "dá para confiar nos números?" — desde quando há leitura, a última, e
//     quantos dias tiveram número.
//
// O QUE O PADRÃO PROÍBE AQUI, E POR QUÊ CADA COISA ESTÁ COMO ESTÁ:
//   · regra 3 — ALCANCE NÃO SE SOMA, nem entre dias nem entre contas: a mesma pessoa conta duas
//     vezes. Por isso o alcance diário aparece como MELHOR DIA (com a data) e nunca como total; o
//     único alcance de janela que entra é o que a rede dá pronto (`alcance_28d`), por conta.
//   · regra 2 — dia sem leitura não é dia de zero: a linha quebra e a contagem fica de fora.
//   · regra 6 — o nome da rede vai na ponta da linha, porque com quatro redes no mesmo gráfico há
//     par de cor fraco (rosa e laranja).
//   · regra 10 — o que não tem dado aparece como forma vazia dizendo QUEM ENTREGA, não some.

const n = (v: number | null | undefined) => (v == null ? '—' : v.toLocaleString('pt-BR'));
const br = (d: string) => d.slice(8, 10) + '/' + d.slice(5, 7);
const diasAte = (d: string) =>
  Math.round((Date.parse(`${new Date().toISOString().slice(0, 10)}T00:00:00Z`) - Date.parse(`${d}T00:00:00Z`)) / 864e5);

/** Linha do período com o nome da rede na ponta (regra 6). Quebra no dia sem número (regra 2). */
function LinhaRede({ serie, rede }: { serie: Array<number | null>; rede: string }) {
  const w = 150, h = 30;
  const nums = serie.filter((v): v is number => v != null);
  const cor = corDaRede(rede);
  if (!nums.length) {
    return <div className="h-[30px] flex items-center font-mono text-[9px] uppercase tracking-wider text-muted">
      sem número no período
    </div>;
  }
  const max = Math.max(...nums), min = Math.min(...nums), span = max - min || 1;
  const x = (i: number) => (serie.length < 2 ? w : (i / (serie.length - 1)) * w);
  const y = (v: number) => h - ((v - min) / span) * (h - 3) - 1.5;
  const segs: string[] = [];
  let atual: string[] = [];
  serie.forEach((v, i) => {
    if (v == null) { if (atual.length > 1) segs.push(atual.join(' ')); atual = []; return; }
    atual.push(`${atual.length ? 'L' : 'M'}${x(i).toFixed(1)},${y(v).toFixed(1)}`);
  });
  if (atual.length > 1) segs.push(atual.join(' '));
  const ultimo = [...serie].reverse().findIndex((v) => v != null);
  const iUlt = ultimo < 0 ? -1 : serie.length - 1 - ultimo;
  return (
    <svg width={w} height={h} className="overflow-visible shrink-0">
      {segs.map((d, i) => <path key={i} d={d} fill="none" stroke={cor} strokeWidth="1.25" />)}
      {segs.length === 0 && iUlt >= 0 && (
        <circle cx={x(iUlt)} cy={y(serie[iUlt] as number)} r="1.6" fill={cor} />
      )}
    </svg>
  );
}

type Props = {
  quadro: Quadro;
  casa: ContaDia[];
  pulsoLeituras: PulsoLeituraDia[];
  dias: string[];
  recorte: Recorte;
  controle: Controle[];
  estoque: Estoque[];
  onFechar: () => void;
};

export default function DetalheQuadro({
  quadro, casa, pulsoLeituras, dias, recorte, controle, estoque, onFechar,
}: Props) {
  const doPulso = quadro.fonte === 'pecas';
  const marca = doPulso ? quadro.chave.replace(/^pulso:/, '') : quadro.chave;

  // Uma linha por conta × rede, nas duas fontes — a mesma forma para as duas seções.
  type Unidade = {
    conta: string; rede: string;
    views: number | null; inter: number | null; seg: number | null; segDia: string | null;
    segNovos: number | null;
    alcanceMelhor: { v: number; dia: string } | null; alcance28: { v: number; dia: string } | null;
    visitas: number | null;
    serie: Array<number | null>;
    primeiroDia: string | null; ultimoDiaComNumero: string | null;
    diasComNumero: number; diasNaJanela: number;
  };

  const unidades: Unidade[] = [];
  if (!doPulso) {
    const linhas = casa.filter((l) => l.marca === marca);
    const chaves = [...new Set(linhas.map((l) => `${l.conta}\u0000${l.rede}`))];
    for (const k of chaves) {
      const [conta, rede] = k.split('\u0000');
      // ORDENAR É OBRIGATÓRIO: a consulta não pede ordem, então "a primeira linha" não é "o dia
      // mais antigo". Sem isto a coluna "desde" mostrava 18/11 ao lado de "29 de 30 dias com
      // número" — duas coisas que não cabem juntas numa janela de 30 dias (visto no ar, 03/12).
      const dela = linhas.filter((l) => l.conta === conta && l.rede === rede)
        .slice().sort((a, b) => a.data.localeCompare(b.data));
      const comNum = dela.filter((l) => l.views != null);
      const comSeg = dela.filter((l) => l.seguidores != null);
      const comAlc = dela.filter((l) => l.alcance != null);
      const comA28 = dela.filter((l) => l.alcance_28d != null);
      const melhor = comAlc.length
        ? comAlc.reduce((a, b) => ((a.alcance ?? 0) >= (b.alcance ?? 0) ? a : b)) : null;
      const a28 = comA28.length ? comA28[comA28.length - 1] : null;
      const porDia = new Map(dela.filter((l) => l.views != null).map((l) => [l.data, l.views as number]));
      unidades.push({
        conta, rede,
        views: comNum.length ? comNum.reduce((s, l) => s + (l.views ?? 0), 0) : null,
        inter: dela.some((l) => l.interacoes != null)
          ? dela.reduce((s, l) => s + (l.interacoes ?? 0), 0) : null,
        seg: comSeg.length ? (comSeg[comSeg.length - 1].seguidores ?? null) : null,
        segDia: comSeg.length ? comSeg[comSeg.length - 1].data : null,
        segNovos: dela.some((l) => l.seguidores_novos != null)
          ? dela.reduce((s, l) => s + (l.seguidores_novos ?? 0), 0) : null,
        alcanceMelhor: melhor ? { v: melhor.alcance as number, dia: melhor.data } : null,
        alcance28: a28 ? { v: a28.alcance_28d as number, dia: a28.data } : null,
        visitas: dela.some((l) => l.visitas_perfil != null)
          ? dela.reduce((s, l) => s + (l.visitas_perfil ?? 0), 0) : null,
        serie: dias.map((d) => porDia.get(d) ?? null),
        primeiroDia: comNum.length ? comNum[0].data : null,
        ultimoDiaComNumero: comNum.length ? comNum[comNum.length - 1].data : null,
        diasComNumero: comNum.length, diasNaJanela: dela.length,
      });
    }
  } else {
    const linhas = pulsoLeituras.filter((l) => l.marca === marca && dias.includes(l.dia));
    const chaves = [...new Set(linhas.map((l) => `${l.conta}\u0000${l.plataforma}`))];
    for (const k of chaves) {
      const [conta, rede] = k.split('\u0000');
      const dela = linhas.filter((l) => l.conta === conta && l.plataforma === rede)
        .slice().sort((a, b) => a.dia.localeCompare(b.dia));
      const porDia = new Map<string, number>();
      for (const l of dela) porDia.set(l.dia, (porDia.get(l.dia) ?? 0) + (l.views ?? 0));
      const diasDela = [...porDia.keys()].sort();
      unidades.push({
        conta, rede,
        views: dela.reduce((s, l) => s + (l.views ?? 0), 0),
        inter: dela.reduce((s, l) => s + (l.likes ?? 0) + (l.comentarios ?? 0) + (l.shares ?? 0), 0),
        seg: null, segDia: null, segNovos: null,
        alcanceMelhor: null, alcance28: null, visitas: null,
        serie: dias.map((d) => porDia.get(d) ?? null),
        primeiroDia: diasDela[0] ?? null,
        ultimoDiaComNumero: diasDela[diasDela.length - 1] ?? null,
        diasComNumero: diasDela.length, diasNaJanela: dias.length,
      });
    }
  }
  unidades.sort((a, b) => (b.views ?? -1) - (a.views ?? -1));

  const fonte = doPulso ? 'as peças somaram' : 'a rede informa';
  const temAlcance = unidades.some((u) => u.alcanceMelhor);
  const temA28 = unidades.some((u) => u.alcance28);

  return (
    <div className="border border-outline/15 bg-surface-container">
      <div className="px-3 py-2 border-b border-outline/15 flex items-center justify-between gap-2">
        <div className="font-mono text-[10px] uppercase tracking-[0.18em] text-muted">
          {quadro.nome} · detalhe · {fonte}
        </div>
        <button onClick={onFechar} className="text-muted hover:text-on-surface" aria-label="fechar detalhe">
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* AUDIÊNCIA — quanto rendeu no período, pelo número que a própria rede dá, por dia. */}
      <div className="px-3 py-2 border-b border-outline/15">
        <div className="font-mono text-[10px] uppercase tracking-[0.18em] text-secondary mb-2">
          Audiência · quanto rendeu no período?
        </div>
        {unidades.length === 0 ? (
          <div className="text-[12px] text-muted">
            Nenhuma conta desta unidade no recorte. Quem entrega a leitura é o motor de marketing
            (digiai_mkt) para a casa, e o espelho do Pulso para os canais dele.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-[12px]">
              <thead>
                <tr className="text-muted font-mono text-[10px] uppercase tracking-wider">
                  <th className="text-left font-normal pb-1 pr-3">conta · rede</th>
                  <th className="text-right font-normal pb-1 px-2">views</th>
                  <th className="text-right font-normal pb-1 px-2">interações</th>
                  <th className="text-right font-normal pb-1 px-2">seguidores</th>
                  <th className="text-right font-normal pb-1 px-2">novos</th>
                  <th className="text-left font-normal pb-1 pl-3">no período</th>
                </tr>
              </thead>
              <tbody>
                {unidades.map((u) => (
                  <tr key={`${u.conta}|${u.rede}`} className="border-t border-outline/10">
                    <td className="py-1.5 pr-3">
                      <span className="text-on-surface">{u.conta}</span>
                      <span className="text-muted"> · {u.rede}</span>
                    </td>
                    <td className="py-1.5 px-2 text-right text-on-surface">{n(u.views)}</td>
                    <td className="py-1.5 px-2 text-right text-secondary">{n(u.inter)}</td>
                    <td className="py-1.5 px-2 text-right text-secondary">
                      {u.seg == null ? '—' : n(u.seg)}
                      {u.segDia && <span className="text-muted text-[10px]"> {br(u.segDia)}</span>}
                    </td>
                    <td className="py-1.5 px-2 text-right text-secondary">{n(u.segNovos)}</td>
                    <td className="py-1.5 pl-3">
                      <div className="flex items-center gap-1.5">
                        <LinhaRede serie={u.serie} rede={u.rede} />
                        <span className="text-[10px] text-muted">{u.rede}</span>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <div className="text-[11px] text-muted mt-2 space-y-1">
          <div>
            <span className="text-on-surface">Views e interações somam; seguidores não.</span>{' '}
            Seguidores é censo do dia (a data vai ao lado) e "novos" é o ganho do período, que a rede
            entrega por dia. Dia sem leitura quebra a linha em vez de descer a zero.
          </div>
          {temAlcance ? (
            <div>
              <span className="text-on-surface">Alcance não se soma</span> — nem entre dias, nem entre
              contas: a mesma pessoa conta duas vezes. Melhor dia da janela:{' '}
              {unidades.filter((u) => u.alcanceMelhor).map((u) => (
                `${u.rede} ${n(u.alcanceMelhor!.v)} em ${br(u.alcanceMelhor!.dia)}`
              )).join(' · ')}.
              {temA28 && (
                <> Alcance de 28 dias, que a rede dá pronto por conta:{' '}
                  {unidades.filter((u) => u.alcance28).map((u) => (
                    `${u.rede} ${n(u.alcance28!.v)} (leitura de ${br(u.alcance28!.dia)})`
                  )).join(' · ')}.</>
              )}
            </div>
          ) : (
            <div>
              <span className="text-on-surface">Sem alcance aqui:</span> {doPulso
                ? 'o espelho do Pulso entrega ganho de peça, não alcance de conta.'
                : 'YouTube e TikTok não dão alcance por conta nesta coleta; quem entrega alcance é a Meta, nas contas de Facebook e Instagram.'}
            </div>
          )}
        </div>
      </div>

      {/* CONFIANÇA — dá para confiar nos números? */}
      <div className="px-3 py-2">
        <div className="font-mono text-[10px] uppercase tracking-[0.18em] text-secondary mb-2">
          Confiança · dá para confiar nos números?
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-[12px]">
            <thead>
              <tr className="text-muted font-mono text-[10px] uppercase tracking-wider">
                <th className="text-left font-normal pb-1 pr-3">conta · rede</th>
                <th className="text-left font-normal pb-1 px-2">desde</th>
                <th className="text-left font-normal pb-1 px-2">última com número</th>
                <th className="text-right font-normal pb-1 px-2">dias com número</th>
                <th className="text-left font-normal pb-1 pl-3">estado</th>
              </tr>
            </thead>
            <tbody>
              {unidades.map((u) => {
                const atraso = u.ultimoDiaComNumero ? diasAte(u.ultimoDiaComNumero) : null;
                const cega = u.diasComNumero === 0;
                const velha = !cega && atraso != null && atraso >= 3;
                return (
                  <tr key={`${u.conta}|${u.rede}`} className="border-t border-outline/10">
                    <td className="py-1.5 pr-3">
                      <span className="text-on-surface">{u.conta}</span>
                      <span className="text-muted"> · {u.rede}</span>
                    </td>
                    <td className="py-1.5 px-2 text-secondary">
                      {u.primeiroDia ? br(u.primeiroDia) : '—'}
                    </td>
                    <td className="py-1.5 px-2 text-secondary">
                      {u.ultimoDiaComNumero ? br(u.ultimoDiaComNumero) : '—'}
                      {atraso != null && atraso > 0 && (
                        <span className="text-muted text-[10px]"> há {atraso}d</span>
                      )}
                    </td>
                    <td className="py-1.5 px-2 text-right text-secondary">
                      {u.diasComNumero} de {u.diasNaJanela}
                    </td>
                    <td className="py-1.5 pl-3">
                      {cega ? (
                        <span className="text-warning">sem número nenhum na janela</span>
                      ) : velha ? (
                        <span className="text-warning">última leitura há {atraso} dias</span>
                      ) : (
                        <span className="text-muted">no prazo da rede</span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <div className="text-[11px] text-muted mt-2">
          <span className="text-on-surface">"Desde" é o primeiro dia COM NÚMERO dentro do recorte</span>,
          não a idade da conta — recorte curto encurta a coluna. "Dias com número" conta só o que a
          rede entregou; o resto não virou zero em lugar nenhum. Conta que fecha a janela sem número
          nenhum não está atrasada: está fora de toda soma desta página.
        </div>
      </div>

      <SecoesPecasProducao
        marca={marca}
        nome={quadro.nome}
        doPulso={doPulso}
        contasDoPulso={[...new Set(unidades.map((u) => u.conta))]}
        recorte={recorte}
        controle={controle}
        estoque={estoque.find((e) => e.marca === marca) ?? null}
      />
    </div>
  );
}
