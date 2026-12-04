import { createContext, useContext } from 'react';
import { AlertTriangle } from 'lucide-react';
import { Barra, Coluna, Funil, Quadro, botao, foco } from './ReceitaUI';

// O painel de uma ideia da Receita (migration 281; pedido do dono em 03/12/2026).
//
// POR QUE EXISTE: a ficha era texto de cima a baixo e o dono disse "muita informação bagunçada, sem diagramação,
// e nem nada cards, gráficos". O painel é o mesmo conteúdo em forma: cada aba faz UMA pergunta, responde com um
// número e mostra os blocos que sustentam a resposta. Desenho escolhido por ele no mock
// `Cockpit/receita/mocks/detalhe-ideia-3-opcoes-2026-12-03.html` (opção 3, em abas).
//
// O dado vem do banco (`painel` em `v_receita_ideias`), gravado pela carga a partir de
// `Cockpit/receita/paineis/<slug>.json`. Esta tela NÃO calcula número: desenha o que veio, com a fonte embaixo.
// Bloco de tipo que ela não conhece aparece dito, não some: painel novo com tela velha não pode esconder dado.
//
// Sem biblioteca de gráfico, como o resto da página: barra, coluna e quadro em HTML, com o número escrito ao
// lado de toda forma. Cor só dos tokens do tema; "previsto" é hachura na cor do texto, não uma cor nova.

export type Tom = 'neutro' | 'bom' | 'atencao' | 'ruim' | 'segunda' | 'previsto';
interface Medida { rotulo: string; valor: number; texto: string; tom?: Tom }
interface Base { titulo?: string; fonte?: string; selos?: { titulo?: string; itens: string[] } }
// Cartão de quadro com `ok` é item que o Receita OFERECE à decisão do dono (migration 282). `fila` é o cartão
// que nasce no quadro de andamento depois do ok; `quem` é quem o faz; `condicao` é o que ainda o segura.
interface CartaoQuadro { titulo: string; pares?: [string, string][]; ok?: string; fila?: string; quem?: string; condicao?: string }
export type Bloco = Base & (
  | { tipo: 'texto'; texto: string }
  | { tipo: 'lista'; itens: string[] }
  | { tipo: 'tiles'; itens: { rotulo?: string; valor: string; nota?: string; tom?: Tom; aberto?: boolean }[] }
  | { tipo: 'barras' | 'colunas' | 'partes'; itens: Medida[]; legenda?: { rotulo: string; tom?: Tom }[] }
  | { tipo: 'funil'; degraus: { rotulo: string; n: number }[] }
  | { tipo: 'medidor'; itens: { feito: number; total: number; rotulo: string; tom?: Tom }[] }
  | { tipo: 'cartoes'; itens: { titulo: string; texto?: string; rodape?: string; tom?: Tom }[] }
  | { tipo: 'quadro'; colunas: { titulo: string; tom?: Tom; cartoes: CartaoQuadro[] }[] }
  | { tipo: 'lado'; blocos: Bloco[] }
  | { tipo: 'detalhe'; nome: string; selo?: { tom?: Tom; texto: string }; numero: string; rotulo: string; aberto?: boolean; blocos: Bloco[] }
);
export interface Risco { tom: 'ruim' | 'atencao'; titulo: string; texto: string; fonte?: string }
export interface AbaPainel { id: string; nome: string; conta: string; pergunta: string; numero?: string; frase?: string; blocos: Bloco[] }
export interface Painel { riscos?: Risco[]; abas: AbaPainel[]; atualizado_em?: string }

// O OK DO DONO (migration 282; regra dele em 03/12/2026: "o ok só registra a decisão e libera o agente").
// O botão só aparece para o papel que o banco aceita; quem recusa de verdade é a RPC, não esta tela. O ok não
// executa nada: o que sai da casa, move dinheiro ou cria cadastro continua pedindo a palavra no canal de cada um.
export interface Ok { chave: string; por: string; em: string }
export interface ItemComOk { chave: string; titulo: string; fila: string; quem?: string; condicao?: string; aba: { id: string; nome: string } }
// `gravando` é o conjunto das chaves com gravação em curso: cada botão trava SOZINHO. Travar todos enquanto um
// grava fazia o clique seguinte se perder sem aviso (03/12/2026: o dono clicou em várias peças e só uma gravou).
export interface ControleOk { oks: Ok[]; pode: boolean; gravando: ReadonlySet<string>; dar: (chave: string, ok: boolean) => void }
export const OkContexto = createContext<ControleOk | null>(null);
export const diaDoOk = (iso: string) => new Date(iso).toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' });

// Todos os itens que o painel oferece ao ok, na ordem em que aparecem, com a aba onde está o botão.
export function itensComOk(painel: Painel | null): ItemComOk[] {
  if (!painel) return [];
  const achados: ItemComOk[] = [];
  const varre = (blocos: Bloco[], aba: { id: string; nome: string }) => blocos.forEach((b) => {
    if (b.tipo === 'lado' || b.tipo === 'detalhe') varre(b.blocos, aba);
    else if (b.tipo === 'quadro') {
      b.colunas.forEach((c) => c.cartoes.forEach((x) => {
        if (x.ok) achados.push({ chave: x.ok, titulo: x.titulo, fila: x.fila ?? x.titulo, quem: x.quem, condicao: x.condicao, aba });
      }));
    }
  });
  painel.abas.forEach((a) => varre(a.blocos, { id: a.id, nome: a.nome }));
  return achados;
}

function BotaoOk({ chave }: { chave: string }) {
  const c = useContext(OkContexto);
  if (!c) return null;
  const dado = c.oks.find((o) => o.chave === chave);
  return (
    <div className="flex flex-wrap items-center gap-2 pt-1">
      {dado && <SeloTom tom="bom">{c.pode ? 'ok teu' : 'ok do dono'} em {diaDoOk(dado.em)}</SeloTom>}
      {c.pode ? (
        <button type="button" disabled={c.gravando.has(chave)} aria-pressed={!!dado} onClick={() => c.dar(chave, !dado)}
                className={`${botao} ${dado ? 'border-outline/30 text-on-surface-variant hover:bg-surface-highest' : 'border-action bg-action text-on-action'}`}>
          {c.gravando.has(chave) ? 'gravando…' : dado ? 'Tirar o ok' : 'Dar ok'}
        </button>
      ) : !dado && <span className="text-[11px] text-muted">sem ok do dono</span>}
    </div>
  );
}

// Classe escrita inteira, não montada: o Tailwind só gera o que encontra literal no código.
const PREENCHE: Record<Tom, string> = {
  neutro: 'bg-outline-strong', bom: 'bg-success', atencao: 'bg-warning', ruim: 'bg-danger',
  segunda: 'bg-on-surface-variant', previsto: 'border border-current text-action',
};
const SELO: Record<Tom, string> = {
  neutro: 'bg-surface-high text-muted border-outline/30', bom: 'bg-success-bg text-success border-success-bd',
  atencao: 'bg-warning-bg text-warning border-warning-bd', ruim: 'bg-danger-bg text-danger border-danger-bd',
  segunda: 'bg-surface-high text-on-surface-variant border-outline/30', previsto: 'border-dashed border-outline-strong text-on-surface-variant',
};
const BORDA: Record<Tom, string> = {
  neutro: 'border-l-outline-strong', bom: 'border-l-success', atencao: 'border-l-warning', ruim: 'border-l-danger',
  segunda: 'border-l-outline-strong', previsto: 'border-l-outline-strong',
};
const preenche = (t?: Tom) => (t ? PREENCHE[t] : 'bg-action');
const hachura = (t?: Tom) => (t === 'previsto'
  ? { backgroundImage: 'repeating-linear-gradient(135deg, currentColor 0 3px, transparent 3px 6px)' } : undefined);
const tomBarra = (t?: Tom) => (t === 'bom' || t === 'atencao' || t === 'ruim' ? t : 'neutro');

export function SeloTom({ tom = 'neutro', children }: { tom?: Tom; children: React.ReactNode }) {
  return <span className={`border px-1.5 py-0.5 font-mono text-[9px] uppercase tracking-wider ${SELO[tom]}`}>{children}</span>;
}

const Fonte = ({ children }: { children: React.ReactNode }) => <p className="text-[11px] leading-snug text-muted">{children}</p>;
const Amostra = ({ tom }: { tom?: Tom }) => <span aria-hidden="true" className={`inline-block h-2.5 w-2.5 shrink-0 ${preenche(tom)}`} style={hachura(tom)} />;

// Os riscos ficam FORA das abas, em cima de todas: risco não se esconde atrás de clique (R-046).
export function Riscos({ riscos }: { riscos: Risco[] }) {
  if (!riscos.length) return null;
  return (
    <div className="grid gap-3 md:grid-cols-2">
      {riscos.map((r) => (
        <div key={r.titulo} role="note" aria-label={r.tom === 'ruim' ? 'Risco' : 'Atenção'}
             className={`space-y-1 border border-l-4 p-3 ${r.tom === 'ruim' ? 'border-danger-bd bg-danger-bg' : 'border-warning-bd bg-warning-bg'}`}>
          <h3 className={`flex items-start gap-2 text-[14px] font-semibold ${r.tom === 'ruim' ? 'text-danger' : 'text-warning'}`}>
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" /> {r.titulo}
          </h3>
          <p className="text-[13px] leading-relaxed text-on-surface">{r.texto}</p>
          {r.fonte && <p className="text-[12px] text-on-surface-variant">{r.fonte}</p>}
        </div>
      ))}
    </div>
  );
}

export function AbaDoPainel({ aba }: { aba: AbaPainel }) {
  return (
    <article className="space-y-4 border border-outline/15 bg-surface-container p-4">
      <div className="space-y-2">
        <h3 className="font-serif text-lg font-semibold text-on-surface">{aba.pergunta}</h3>
        {aba.numero && (
          <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
            <span className="font-serif text-3xl tabular-nums text-on-surface">{aba.numero}</span>
            {aba.frase && <span className="max-w-2xl text-[14px] text-on-surface-variant">{aba.frase}</span>}
          </div>
        )}
      </div>
      <Blocos blocos={aba.blocos} />
    </article>
  );
}

function Blocos({ blocos }: { blocos: Bloco[] }) {
  return <div className="space-y-4">{blocos.map((b, k) => <Um key={k} b={b} />)}</div>;
}

function Um({ b }: { b: Bloco }) {
  if (b.tipo === 'lado') {
    return <div className="grid gap-6 lg:grid-cols-2">{b.blocos.map((x, k) => <Um key={k} b={x} />)}</div>;
  }
  if (b.tipo === 'detalhe') {
    return (
      <details open={b.aberto} className="group border border-outline/15 bg-surface">
        <summary className={`flex min-h-[44px] cursor-pointer flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2 hover:bg-surface-high ${foco}`}>
          <span className="text-[14px] font-semibold text-on-surface">{b.nome}</span>
          {b.selo && <SeloTom tom={b.selo.tom}>{b.selo.texto}</SeloTom>}
          <span className="ml-auto text-right">
            <span className="block font-serif text-lg tabular-nums text-on-surface">{b.numero}</span>
            <span className="block text-[11px] text-muted">{b.rotulo}</span>
          </span>
        </summary>
        <div className="border-t border-outline/10 p-3"><Blocos blocos={b.blocos} /></div>
      </details>
    );
  }
  return (
    <section className="min-w-0 space-y-2">
      {b.titulo && <h4 className="text-[13px] font-semibold text-on-surface">{b.titulo}</h4>}
      <Corpo b={b} />
      {b.selos && (
        <div className="space-y-1">
          {b.selos.titulo && <Fonte>{b.selos.titulo}</Fonte>}
          <div className="flex flex-wrap gap-1.5">{b.selos.itens.map((s) => <SeloTom key={s}>{s}</SeloTom>)}</div>
        </div>
      )}
      {b.fonte && <Fonte>{b.fonte}</Fonte>}
    </section>
  );
}

function Corpo({ b }: { b: Exclude<Bloco, { tipo: 'lado' | 'detalhe' }> }) {
  switch (b.tipo) {
    case 'texto':
      return <p className="max-w-3xl text-[14px] leading-relaxed text-on-surface">{b.texto}</p>;
    case 'lista':
      return <ul className="max-w-4xl list-disc space-y-1 pl-5 text-[13px] leading-relaxed text-on-surface">{b.itens.map((t, k) => <li key={k}>{t}</li>)}</ul>;
    case 'tiles':
      return (
        <dl className="grid grid-cols-[repeat(auto-fit,minmax(150px,1fr))] gap-2">
          {b.itens.map((t, k) => (
            <div key={k} className={`border p-3 ${t.aberto ? 'border-dashed border-outline-strong' : 'border-outline/15 bg-surface-container'}`}>
              {t.rotulo && <dt className="font-mono text-[9px] uppercase tracking-wider text-muted">{t.rotulo}</dt>}
              <dd className={`font-serif text-xl tabular-nums ${t.tom === 'ruim' ? 'text-danger' : t.tom === 'atencao' ? 'text-warning' : 'text-on-surface'}`}>{t.valor}</dd>
              {t.nota && <dd className="mt-0.5 text-[12px] leading-snug text-muted">{t.nota}</dd>}
            </div>
          ))}
        </dl>
      );
    case 'barras': {
      const topo = Math.max(1, ...b.itens.map((i) => i.valor));
      return (
        <ul className="space-y-1.5">
          {b.itens.map((i) => (
            <li key={i.rotulo} className="grid grid-cols-[minmax(6rem,12rem)_1fr_auto] items-center gap-2 text-[12px]">
              <span className="text-on-surface-variant">{i.rotulo}</span>
              <span className="h-3 bg-surface-highest" aria-hidden="true">
                <span className={`block h-full ${preenche(i.tom)}`} style={{ width: `${Math.max(i.valor > 0 ? 1.5 : 0, (i.valor / topo) * 100)}%`, ...hachura(i.tom) }} />
              </span>
              <span className="text-right font-mono text-[12px] tabular-nums text-on-surface">{i.texto}</span>
            </li>
          ))}
        </ul>
      );
    }
    case 'colunas': {
      const topo = Math.max(1, ...b.itens.map((i) => i.valor));
      return (
        <div className="space-y-2">
          <ul className="flex items-end gap-2 border-b border-outline/30">
            {b.itens.map((i) => (
              <li key={i.rotulo} className="flex min-w-0 flex-1 flex-col items-center gap-1">
                <span className="font-mono text-[12px] tabular-nums text-on-surface">{i.texto}</span>
                <span className={`block w-full max-w-[56px] ${preenche(i.tom)}`} aria-hidden="true"
                      style={{ height: `${Math.max(2, Math.round((i.valor / topo) * 110))}px`, ...hachura(i.tom) }} />
              </li>
            ))}
          </ul>
          <ul className="flex gap-2" aria-hidden="true">
            {b.itens.map((i) => <li key={i.rotulo} className="min-w-0 flex-1 text-center text-[11px] leading-tight text-on-surface-variant">{i.rotulo}</li>)}
          </ul>
          {b.legenda && (
            <ul className="flex flex-wrap gap-x-4 gap-y-1 text-[12px] text-on-surface-variant">
              {b.legenda.map((l) => <li key={l.rotulo} className="flex items-center gap-1.5"><Amostra tom={l.tom} />{l.rotulo}</li>)}
            </ul>
          )}
        </div>
      );
    }
    case 'partes':
      return (
        <div className="space-y-2">
          <div className="flex h-5 gap-0.5" aria-hidden="true">
            {b.itens.map((i) => <span key={i.rotulo} className={preenche(i.tom)} style={{ flexGrow: i.valor, flexBasis: 0, minWidth: i.valor > 0 ? 4 : 0, ...hachura(i.tom) }} />)}
          </div>
          <ul className="flex flex-wrap gap-x-4 gap-y-1 text-[12px] text-on-surface-variant">
            {b.itens.map((i) => (
              <li key={i.rotulo} className="flex items-center gap-1.5">
                <Amostra tom={i.tom} />{i.rotulo} <strong className="font-mono font-semibold tabular-nums text-on-surface">{i.texto}</strong>
              </li>
            ))}
          </ul>
        </div>
      );
    case 'funil':
      return <Funil degraus={b.degraus} />;
    case 'medidor':
      return <div className="max-w-xl space-y-2">{b.itens.map((m) => <Barra key={m.rotulo} feito={m.feito} total={m.total} rotulo={m.rotulo} tom={tomBarra(m.tom)} />)}</div>;
    case 'cartoes':
      return (
        <ul className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {b.itens.map((c) => (
            <li key={c.titulo} className={`space-y-1.5 border border-l-4 border-outline/15 bg-surface p-3 ${BORDA[c.tom ?? 'neutro']}`}>
              <h5 className="text-[14px] font-semibold text-on-surface">{c.titulo}</h5>
              {c.texto && <p className="text-[13px] leading-relaxed text-on-surface-variant">{c.texto}</p>}
              {c.rodape && <p className="text-[11px] text-muted">{c.rodape}</p>}
            </li>
          ))}
        </ul>
      );
    case 'quadro':
      return (
        <Quadro rotulo={b.titulo ?? 'Quadro'}>
          {b.colunas.map((c) => (
            <Coluna key={c.titulo} titulo={c.titulo} n={c.cartoes.length} tom={tomBarra(c.tom)} largura="min-w-[220px] flex-1" vazio="nenhuma">
              {c.cartoes.map((x) => (
                <li key={x.titulo} className="space-y-1.5 p-3">
                  <p className="text-[13px] font-semibold text-on-surface">{x.titulo}</p>
                  {x.pares && (
                    <dl className="grid grid-cols-[auto_1fr] gap-x-2 gap-y-1 text-[12px]">
                      {x.pares.map(([r, t]) => (
                        <div key={r} className="contents">
                          <dt className="pt-0.5 font-mono text-[9px] uppercase tracking-wider text-muted">{r}</dt>
                          <dd className="text-on-surface-variant">{t}</dd>
                        </div>
                      ))}
                    </dl>
                  )}
                  {x.ok && <BotaoOk chave={x.ok} />}
                </li>
              ))}
            </Coluna>
          ))}
        </Quadro>
      );
    default:
      // Painel gravado com um tipo que esta versão da tela não desenha: dizer, em vez de sumir com o dado.
      return <p className="border border-dashed border-outline-strong p-2 text-[12px] text-muted">Bloco “{(b as { tipo: string }).tipo}” que esta versão da tela ainda não desenha.</p>;
  }
}
