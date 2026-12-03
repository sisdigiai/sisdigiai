import { useEffect, useState } from 'react';
import { ExternalLink } from 'lucide-react';
import { supabase } from '../../lib/supabase';
import { corDaRede } from '../../lib/redes';
import type { Recorte } from '../../lib/recorte';
import type { Controle, Estoque } from './Panorama';

// AS SEÇÕES "PEÇAS" E "PRODUÇÃO" DO PADRÃO DE PAINEL (03/12/2026, "pode fazer as etapas de peças e
// produção" do dono). Padrão: `Cockpit/design_system/padrao-painel.md`, seção 2.
//   · Peças responde "qual peça rendeu, e que tipo repetir?" — pelo GANHO da peça entre uma leitura
//     e a outra, nunca pelo total de vida dela.
//   · Produção responde "sai hoje, e dá para continuar saindo?" — fila e controle, lidos na hora.
//
// AS DUAS REGRAS QUE MANDAM NO DESENHO DAQUI:
//   · regra 12 — SOMA DE GANHO DIZ QUANTAS PEÇAS FICARAM DE FORA. Peça lida uma vez só não tem
//     ganho medido. Medido em 03/12: a Lancaster tem 1.334 peças em 30 dias e só 132 com ganho de
//     7 dias; um "top 5" calado faria parecer que o retrato é de todas.
//   · regra 15 — sem amostra não há veredito: abaixo de 8 peças com leitura de 7 dias a seção diz
//     "pouco dado" em vez de ranquear.
//   · regra 14 — tema e formato só valem dos posts de 07/12/2026 em diante; enquanto isso a seção
//     diz quantas peças têm o atributo, para ninguém ler cobertura parcial como retrato.

const n = (v: number | null | undefined) => (v == null ? '—' : v.toLocaleString('pt-BR'));
const br = (d: string) => d.slice(8, 10) + '/' + d.slice(5, 7);
/** Número quebrado em pt-BR: fôlego e ritmo são decimais e saíam com ponto na tela. */
const dec = (v: number | null | undefined) =>
  v == null ? '—' : v.toLocaleString('pt-BR', { maximumFractionDigits: 1 });
const hhmm = (iso: string) => {
  const d = new Date(iso);
  return d.toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
};

type Peca = {
  peca: string; rede: string; dia: string; idade_dias: number | null;
  views: number | null; views_d7: number | null; engajamento_d7: number | null;
  link: string | null; tema: string | null; formato: string | null;
};
type Pontual = { rede: string; pontualidade: string | null; minutos: number | null };
type LousaLinha = { conta: string | null; rede: string | null; estado: string | null; quando: string | null };

const MIN_AMOSTRA = 8;

export default function SecoesPecasProducao({
  marca, nome, doPulso, contasDoPulso, recorte, controle, estoque,
}: {
  marca: string; nome: string; doPulso: boolean; contasDoPulso: string[];
  recorte: Recorte; controle: Controle[]; estoque: Estoque | null;
}) {
  const [pecas, setPecas] = useState<Peca[] | null>(null);
  const [contagem, setContagem] = useState<{ total: number; comGanho: number; comTema: number } | null>(null);
  const [pontual, setPontual] = useState<Pontual[] | null>(null);
  const [lousa, setLousa] = useState<LousaLinha[] | null>(null);

  useEffect(() => {
    let vivo = true;
    (async () => {
      // Peça é da casa: o espelho do Pulso entrega ganho por CONTA, não por peça (regra 10 adiante).
      if (!doPulso) {
        let topo = supabase.from('v_mkt_resultado_peca')
          .select('peca, rede, dia, idade_dias, views, views_d7, engajamento_d7, link, tema, formato')
          .eq('marca', marca).not('views_d7', 'is', null)
          .order('views_d7', { ascending: false }).limit(8);
        let tot = supabase.from('v_mkt_resultado_peca')
          .select('peca', { count: 'exact', head: true }).eq('marca', marca);
        let ganho = supabase.from('v_mkt_resultado_peca')
          .select('peca', { count: 'exact', head: true }).eq('marca', marca).not('views_d7', 'is', null);
        let tema = supabase.from('v_mkt_resultado_peca')
          .select('peca', { count: 'exact', head: true }).eq('marca', marca).not('tema', 'is', null);
        if (recorte.de) {
          topo = topo.gte('dia', recorte.de); tot = tot.gte('dia', recorte.de);
          ganho = ganho.gte('dia', recorte.de); tema = tema.gte('dia', recorte.de);
        }
        if (recorte.rede) {
          topo = topo.eq('rede', recorte.rede); tot = tot.eq('rede', recorte.rede);
          ganho = ganho.eq('rede', recorte.rede); tema = tema.eq('rede', recorte.rede);
        }
        const [a, b, c, d] = await Promise.all([topo, tot, ganho, tema]);
        if (!vivo) return;
        setPecas(a.error ? [] : ((a.data ?? []) as Peca[]));
        setContagem({ total: b.count ?? 0, comGanho: c.count ?? 0, comTema: d.count ?? 0 });

        let p = supabase.from('v_pontualidade').select('rede, pontualidade, minutos').eq('marca', marca);
        if (recorte.de) p = p.gte('dia', recorte.de);
        const pr = await p;
        if (!vivo) return;
        setPontual(pr.error ? [] : ((pr.data ?? []) as Pontual[]));
      } else {
        setPecas([]); setContagem(null); setPontual([]);
        const l = await supabase.from('v_lousa').select('conta, rede, estado, quando').eq('marca', 'pulso');
        if (!vivo) return;
        setLousa(l.error ? [] : ((l.data ?? []) as LousaLinha[]));
      }
    })();
    return () => { vivo = false; };
  }, [marca, doPulso, recorte.de, recorte.rede]);

  const doControle = controle.filter((c) => c.marca === marca && (!recorte.rede || c.rede === recorte.rede));
  const poucaAmostra = (contagem?.comGanho ?? 0) < MIN_AMOSTRA;

  // A produção dos canais do Pulso sai da lousa da casa, por conta — o espelho deles não tem fila.
  const producaoPulso = (() => {
    if (!doPulso || !lousa) return [];
    const minhas = lousa.filter((l) => l.conta && contasDoPulso.includes(l.conta)
      && (!recorte.rede || l.rede === recorte.rede));
    const porRede = new Map<string, { fila: number; publicado: number; proxima: string | null }>();
    for (const l of minhas) {
      const r = l.rede ?? '—';
      const a = porRede.get(r) ?? { fila: 0, publicado: 0, proxima: null };
      if (l.estado === 'agendado' || l.estado === 'planejado') {
        a.fila += 1;
        if (l.estado === 'agendado' && l.quando && (!a.proxima || l.quando < a.proxima)) a.proxima = l.quando;
      }
      if (l.estado === 'publicado') a.publicado += 1;
      porRede.set(r, a);
    }
    return [...porRede.entries()].sort((a, b) => b[1].fila - a[1].fila);
  })();

  return (
    <>
      {/* PEÇAS — qual peça rendeu, pelo ganho entre uma leitura e a outra. */}
      <div className="px-3 py-2 border-t border-outline/15">
        <div className="font-mono text-[10px] uppercase tracking-[0.18em] text-secondary mb-2">
          Peças · qual peça rendeu, e que tipo repetir?
        </div>
        {doPulso ? (
          <div className="text-[12px] text-muted">
            <span className="text-on-surface">Não é daqui:</span> o espelho do Pulso entrega o ganho
            somado por conta e por dia, não peça a peça. Quem tem a peça do Pulso é o app do Pulso —
            esta seção fica vazia de propósito, em vez de somar outra coisa com o mesmo nome.
          </div>
        ) : pecas == null ? (
          <div className="text-[12px] text-muted">lendo…</div>
        ) : poucaAmostra ? (
          <div className="text-[12px] text-muted">
            <span className="text-on-surface">Pouco dado para veredito.</span> {nome} tem{' '}
            {n(contagem?.comGanho)} peça{(contagem?.comGanho ?? 0) === 1 ? '' : 's'} com ganho de 7
            dias medido, de {n(contagem?.total)} no recorte — abaixo de {MIN_AMOSTRA}, que é o
            mínimo da casa para ranquear. Ganho de 7 dias pede peça com pelo menos duas leituras e
            idade suficiente; peça nova ainda não entra.
          </div>
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="w-full text-[12px]">
                <thead>
                  <tr className="text-muted font-mono text-[10px] uppercase tracking-wider">
                    <th className="text-left font-normal pb-1 pr-3">peça</th>
                    <th className="text-left font-normal pb-1 px-2">rede</th>
                    <th className="text-left font-normal pb-1 px-2">saiu</th>
                    <th className="text-right font-normal pb-1 px-2">ganho 7d</th>
                    <th className="text-right font-normal pb-1 px-2">engajou 7d</th>
                    <th className="text-right font-normal pb-1 pl-2">total de vida</th>
                  </tr>
                </thead>
                <tbody>
                  {pecas.map((p) => (
                    <tr key={p.peca} className="border-t border-outline/10">
                      <td className="py-1.5 pr-3">
                        {p.link ? (
                          <a href={p.link} target="_blank" rel="noreferrer noopener"
                            className="text-on-surface hover:underline inline-flex items-center gap-1">
                            abrir na rede <ExternalLink className="w-3 h-3" />
                          </a>
                        ) : <span className="text-muted">sem link</span>}
                        {p.tema && <span className="text-muted"> · {p.tema}</span>}
                      </td>
                      <td className="py-1.5 px-2">
                        <span style={{ color: corDaRede(p.rede) }}>•</span>{' '}
                        <span className="text-secondary">{p.rede}</span>
                      </td>
                      <td className="py-1.5 px-2 text-secondary">
                        {br(p.dia)}
                        {p.idade_dias != null && <span className="text-muted text-[10px]"> há {p.idade_dias}d</span>}
                      </td>
                      <td className="py-1.5 px-2 text-right text-on-surface">{n(p.views_d7)}</td>
                      <td className="py-1.5 px-2 text-right text-secondary">{n(p.engajamento_d7)}</td>
                      <td className="py-1.5 pl-2 text-right text-muted">{n(p.views)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="text-[11px] text-muted mt-2 space-y-1">
              <div className="text-warning">
                <span className="text-on-surface">Quantas ficaram de fora:</span>{' '}
                {n((contagem?.total ?? 0) - (contagem?.comGanho ?? 0))} de {n(contagem?.total)} peças
                do recorte não têm ganho de 7 dias medido e <strong>não entram neste ranking</strong>.
                Peça lida uma vez só não tem ganho; peça nova ainda não completou a janela.
              </div>
              <div>
                <span className="text-on-surface">"Ganho 7d" é a diferença entre leituras</span>, não o
                total de vida da peça — a última coluna mostra o total ao lado, para a diferença ficar
                visível. Ordenar pelo total faria peça velha ganhar sempre.
              </div>
              <div>
                <span className="text-on-surface">Tema e formato:</span> {n(contagem?.comTema)} de{' '}
                {n(contagem?.total)} peças têm tema gravado. O atributo passa a valer para todo post a
                partir de 07/12/2026; até lá não se recorta por ele, e não se inventa para trás.
              </div>
            </div>
          </>
        )}
      </div>

      {/* PRODUÇÃO — sai hoje, e dá para continuar saindo? */}
      <div className="px-3 py-2 border-t border-outline/15">
        <div className="font-mono text-[10px] uppercase tracking-[0.18em] text-secondary mb-2">
          Produção · sai hoje, e dá para continuar saindo?
        </div>
        {doPulso ? (
          producaoPulso.length === 0 ? (
            <div className="text-[12px] text-muted">
              {lousa == null ? 'lendo…' : 'Nenhuma peça deste canal na lousa, neste recorte de rede.'}
            </div>
          ) : (
            <>
              <div className="overflow-x-auto">
                <table className="w-full text-[12px]">
                  <thead>
                    <tr className="text-muted font-mono text-[10px] uppercase tracking-wider">
                      <th className="text-left font-normal pb-1 pr-3">rede</th>
                      <th className="text-right font-normal pb-1 px-2">na fila</th>
                      <th className="text-right font-normal pb-1 px-2">já publicado</th>
                      <th className="text-left font-normal pb-1 pl-2">próxima saída</th>
                    </tr>
                  </thead>
                  <tbody>
                    {producaoPulso.map(([rede, a]) => (
                      <tr key={rede} className="border-t border-outline/10">
                        <td className="py-1.5 pr-3">
                          <span style={{ color: corDaRede(rede) }}>•</span>{' '}
                          <span className="text-secondary">{rede}</span>
                        </td>
                        <td className="py-1.5 px-2 text-right text-on-surface">{n(a.fila)}</td>
                        <td className="py-1.5 px-2 text-right text-secondary">{n(a.publicado)}</td>
                        <td className="py-1.5 pl-2 text-secondary">
                          {a.proxima ? hhmm(a.proxima) : <span className="text-muted">nada agendado</span>}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="text-[11px] text-muted mt-2">
                <span className="text-on-surface">Fonte: a lousa da casa</span>, pelas contas deste
                canal — o espelho do Pulso não publica fila. Por isso esta seção não traz fôlego nem
                pontualidade, que são medidas do motor da casa.
              </div>
            </>
          )
        ) : doControle.length === 0 ? (
          <div className="text-[12px] text-muted">
            Nenhuma rede desta marca no controle, neste recorte. Quem entrega a fila e o controle é o
            motor de marketing (digiai_mkt).
          </div>
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="w-full text-[12px]">
                <thead>
                  <tr className="text-muted font-mono text-[10px] uppercase tracking-wider">
                    <th className="text-left font-normal pb-1 pr-3">rede</th>
                    <th className="text-right font-normal pb-1 px-2">hoje</th>
                    <th className="text-right font-normal pb-1 px-2">7 dias</th>
                    <th className="text-right font-normal pb-1 px-2">na fila</th>
                    <th className="text-left font-normal pb-1 px-2">próxima saída</th>
                    <th className="text-left font-normal pb-1 pl-2">estado</th>
                  </tr>
                </thead>
                <tbody>
                  {[...doControle].sort((a, b) => b.publicadas_7d - a.publicadas_7d).map((c) => {
                    const falhou = c.falhou_hoje === true || (typeof c.falhou_hoje === 'number' && c.falhou_hoje > 0);
                    const filaPresa = c.na_fila > 0 && c.publicadas_7d === 0;
                    const parada = c.dias_sem_sair != null && c.dias_sem_sair >= 7;
                    return (
                      <tr key={c.rede} className="border-t border-outline/10">
                        <td className="py-1.5 pr-3">
                          <span style={{ color: corDaRede(c.rede) }}>•</span>{' '}
                          <span className="text-secondary">{c.rede}</span>
                        </td>
                        <td className="py-1.5 px-2 text-right text-on-surface">{n(c.publicadas_hoje)}</td>
                        <td className="py-1.5 px-2 text-right text-secondary">{n(c.publicadas_7d)}</td>
                        <td className="py-1.5 px-2 text-right text-secondary">{n(c.na_fila)}</td>
                        <td className="py-1.5 px-2 text-secondary">
                          {c.proxima_saida ? hhmm(c.proxima_saida) : <span className="text-muted">nada agendado</span>}
                        </td>
                        <td className="py-1.5 pl-2">
                          {falhou && <span className="text-warning">falhou hoje · </span>}
                          {filaPresa ? (
                            <span className="text-warning">{c.na_fila} na fila e nada saiu em 7 dias</span>
                          ) : parada ? (
                            <span className="text-warning">{c.dias_sem_sair} dias sem sair</span>
                          ) : c.ultima_saida ? (
                            <span className="text-muted">última {hhmm(c.ultima_saida)}</span>
                          ) : (
                            <span className="text-warning">nunca publicou</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <div className="text-[11px] text-muted mt-2 space-y-1">
              {estoque && (
                <div>
                  <span className="text-on-surface">Dá para continuar saindo?</span>{' '}
                  {estoque.dias_de_estoque == null
                    ? 'fôlego não medido — sem ritmo apurado, dividir fila por ritmo daria número inventado.'
                    : <>fôlego de <strong>{dec(estoque.dias_de_estoque)} dias</strong> no ritmo medido
                      {estoque.ritmo_medido != null && <> de {dec(estoque.ritmo_medido)} por dia</>}
                      , com {n(estoque.na_fila)} na fila
                      {estoque.artes_prontas != null && <> e {n(estoque.artes_prontas)} arte{estoque.artes_prontas === 1 ? '' : 's'} pronta{estoque.artes_prontas === 1 ? '' : 's'}</>}.</>}
                </div>
              )}
              {pontual && pontual.length > 0 && (
                <div>
                  <span className="text-on-surface">Sai na hora marcada:</span>{' '}
                  {(() => {
                    const noHorario = pontual.filter((p) => p.pontualidade === 'no horario').length;
                    return `${noHorario} de ${pontual.length} saídas do recorte saíram no horário`;
                  })()}. Atraso aqui é da fila do motor, não da rede — e por isso não muda número de
                  audiência nenhum.
                </div>
              )}
              <div>
                <span className="text-on-surface">"Hoje" é o dia do negócio em BRT</span>, e "na fila"
                conta por marca × rede: a mesma peça marcada em duas redes aparece em duas linhas.
              </div>
            </div>
          </>
        )}
      </div>
    </>
  );
}
