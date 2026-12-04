import { useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, ArrowLeft, Crosshair, Lightbulb, ListChecks } from 'lucide-react';
import { supabase } from '../lib/supabase';
import { useAuth } from '../contexts/AuthContext';
import { Barra, Coluna, ComoLer, Quadro, Tile, diaEscrito, diasAte, emDias, hojeBrt } from './ReceitaUI';
import { AbaDoPainel, OkContexto, Riscos, diaDoOk, itensComOk, type ItemComOk, type Ok, type Painel, type Risco } from './ReceitaPainel';

// Aba Ideias da página Receita (migration 224; pedido do dono em 11/11/2026).
//
// Um lugar só para as ideias do Agente de Receita: cards para comparar, a ficha completa de cada uma e a
// ESCOLHA do dono (foco, depois, não). A escolha é o que esta aba produz — o resto é leitura.
//
// A ficha vem de `Cockpit/receita/ideias/*.md` pela carga. Toda "conta" que aparece aqui é hipótese do
// Receita, salvo quando o próprio texto diz "medido": por isso ela é mostrada como TEXTO, nunca somada
// nem formatada como dinheiro do placar. Somar hipótese daria um total com cara de previsão.
//
// OS PASSOS (migration 279; pedido do dono em 02/12/2026): dentro de cada ficha, o que precisa ser feito,
// por quem e em que estado. Vêm de `Cockpit/receita/passos/<slug>.md` pela carga e são só leitura aqui:
// quem atualiza é o Receita, pelo banco. Prazo nulo aparece como "sem data", nunca como data inventada.
//
// A FICHA EM ABAS (migration 281; pedido do dono em 03/12/2026): a ficha era uma página longa de texto e ele
// disse "muita informação bagunçada, sem diagramação". Agora título, resumo e riscos ficam fixos em cima e o
// resto se divide em abas, com o endereço guardando a aba (`#/receita/ideias/<slug>/<aba>`). A primeira aba é
// o andamento: um quadro que se arruma sozinho pelo estado gravado de cada passo; ninguém arrasta cartão.
// Ideia com painel gravado ganha as abas do painel (`ReceitaPainel.tsx`); ideia sem painel ganha uma aba por
// seção da ficha. Nada do que a ficha mostrava saiu: o texto inteiro e a escolha estão na última aba.
//
// O OK DO DONO (migration 282; regra dele em 03/12/2026: "o ok só registra a decisão e libera o agente"): item
// que o painel oferece (cartão com `ok`) ganha o botão; com o ok, nasce um cartão na fila dos agentes. O ok não
// executa nada e não muda estado de passo. Só o papel que o banco aceita vê o botão; a recusa é da RPC.

interface Item { tipo: 'p' | 'li'; texto: string }
interface SecaoFicha { titulo: string; itens: Item[] }
type Escolha = 'foco' | 'depois' | 'nao';
type EstadoPasso = 'a_fazer' | 'fazendo' | 'feito' | 'travado';
interface Passo {
  ordem: number; texto: string; quem: string; estado: EstadoPasso;
  prazo: string | null; feito_em: string | null; nota: string | null; atualizado_em: string;
}
interface Ideia {
  slug: string; codigo: string; ordem: number; titulo: string; grupo: string; veredito: string;
  resumo: string; conta: string | null; dias: string | null; prova: string | null; origem: string | null;
  secoes: SecaoFicha[]; escolha: Escolha | null; escolha_nota: string | null;
  escolha_por: string | null; escolha_em: string | null; atualizado_em: string;
  passos: Passo[];
  painel: Painel | null;
  oks: Ok[];
}

// Classe escrita inteira, não montada: o Tailwind só gera o que encontra literal no código.
const VEREDITO: Record<string, { rotulo: string; classe: string }> = {
  norte:        { rotulo: 'norte',        classe: 'bg-action text-on-action border-action' },
  forte:        { rotulo: 'forte',        classe: 'bg-success-bg text-success border-success-bd' },
  media:        { rotulo: 'média',        classe: 'bg-info-bg text-info border-info-bd' },
  fraca:        { rotulo: 'fraca',        classe: 'bg-surface-high text-muted border-outline/30' },
  nao_fazer:    { rotulo: 'não fazer',    classe: 'bg-danger-bg text-danger border-danger-bd' },
  congelada:    { rotulo: 'congelada',    classe: 'bg-warning-bg text-warning border-warning-bd' },
  estacionada:  { rotulo: 'estacionada',  classe: 'bg-warning-bg text-warning border-warning-bd' },
  em_andamento: { rotulo: 'em andamento', classe: 'bg-info-bg text-info border-info-bd' },
  morta:        { rotulo: 'morta',        classe: 'bg-danger-bg text-danger border-danger-bd' },
};

const ESCOLHA: Record<Escolha, { rotulo: string; botao: string; classe: string }> = {
  foco:   { rotulo: 'em foco',     botao: 'Focar nesta',  classe: 'bg-action text-on-action border-action' },
  depois: { rotulo: 'para depois', botao: 'Deixar para depois', classe: 'bg-info-bg text-info border-info-bd' },
  nao:    { rotulo: 'descartada',  botao: 'Descartar',    classe: 'bg-surface-high text-muted border-outline/30' },
};

const ESTADO_PASSO: Record<EstadoPasso, { rotulo: string; classe: string }> = {
  a_fazer: { rotulo: 'a fazer', classe: 'bg-surface-high text-muted border-outline/30' },
  fazendo: { rotulo: 'fazendo', classe: 'bg-info-bg text-info border-info-bd' },
  feito:   { rotulo: 'feito',   classe: 'bg-success-bg text-success border-success-bd' },
  travado: { rotulo: 'travado', classe: 'bg-warning-bg text-warning border-warning-bd' },
};

// A chave vem do banco sem acento; nome que a tela não conhece aparece como veio.
const QUEM: Record<string, string> = {
  dono: 'dono', receita: 'Receita', loja: 'loja', mkt: 'Marketing', mkt_clearix: 'Marketing do Clearix',
  eco: 'Orquestrador do eco', app: 'agente do app', geral: 'Orquestrador Geral',
};
const quemFaz = (q: string) => QUEM[q] ?? q;
const proximoPasso = (passos: Passo[]) => passos.find((p) => p.estado !== 'feito') ?? null;

// Passou disto, a tela avisa. Não é trava: quem decide quantas frentes abre é o dono.
const FOCO_DEMAIS = 3;

export const quando = (iso: string) =>
  new Date(iso).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', dateStyle: 'short', timeStyle: 'short' });

// `doc` é o terceiro pedaço do endereço: o arquivo de um pacote (`#/receita/pacotes/<pacote>/<arquivo>`) ou a
// aba aberta na ficha de uma ideia (`#/receita/ideias/<slug>/<aba>`).
type AbaReceita = 'placar' | 'lista' | 'prospeccao' | 'aula' | 'ideias' | 'pacotes';
export function subRotaReceita(): { aba: AbaReceita; slug: string | null; doc: string | null } {
  if (typeof window === 'undefined') return { aba: 'placar', slug: null, doc: null };
  const partes = window.location.hash.replace(/^#\/?/, '').split('/');
  if (partes[0] !== 'receita') return { aba: 'placar', slug: null, doc: null };
  if (partes[1] === 'lista' || partes[1] === 'prospeccao' || partes[1] === 'aula') return { aba: partes[1], slug: null, doc: null };
  if (partes[1] !== 'ideias' && partes[1] !== 'pacotes') return { aba: 'placar', slug: null, doc: null };
  return {
    aba: partes[1],
    slug: partes[2] ? decodeURIComponent(partes[2]) : null,
    doc: partes[3] ? decodeURIComponent(partes[3]) : null,
  };
}

export function useSubRotaReceita() {
  const [sub, setSub] = useState(subRotaReceita);
  useEffect(() => {
    const onHash = () => setSub(subRotaReceita());
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);
  return sub;
}

export default function ReceitaIdeias({ slug, aba }: { slug: string | null; aba: string | null }) {
  const [ideias, setIdeias] = useState<Ideia[] | null>(null);
  const [erro, setErro] = useState<string | null>(null);

  // Várias gravações seguidas pedem várias leituras; só a ÚLTIMA pedida entra na tela. Sem isto, uma leitura
  // antiga que chegasse depois apagaria da tela um ok que já está no banco.
  const ultimaLeitura = useRef(0);
  const carregar = () => {
    const esta = ++ultimaLeitura.current;
    return supabase.from('v_receita_ideias').select('*').order('ordem').then(({ data, error }) => {
      if (esta !== ultimaLeitura.current) return;
      if (error) { setErro(error.message); return; }
      setErro(null);
      setIdeias((data ?? []) as Ideia[]);
    });
  };

  useEffect(() => { carregar(); }, []);

  if (erro) {
    // Relação ausente tem causa conhecida e conserto conhecido: dizer qual, em vez de mostrar o erro cru.
    const semBanco = /v_receita_ideias|does not exist|schema cache/i.test(erro);
    return (
      <Aviso tom="danger">
        {semBanco
          ? 'A aba Ideias ainda não está ligada ao banco: falta aplicar a migration 224 e rodar a carga das fichas.'
          : 'As ideias não carregaram.'}{' '}
        <span className="font-mono text-[11px]">({erro})</span>
      </Aviso>
    );
  }
  if (!ideias) return <Carregando />;
  if (ideias.length === 0) {
    return (
      <Aviso tom="warning">
        Nenhuma ficha no banco. Isto não quer dizer que não há ideias: quer dizer que a carga de{' '}
        <code className="text-[11px]">Cockpit/receita/ideias/</code> ainda não rodou.
      </Aviso>
    );
  }

  if (slug) {
    const ideia = ideias.find((i) => i.slug === slug);
    if (!ideia) {
      return (
        <div className="space-y-3">
          <Voltar />
          <Aviso tom="warning">Não existe ideia com o endereço “{slug}”. Pode ter mudado de nome na carga.</Aviso>
        </div>
      );
    }
    return <Ficha ideia={ideia} aba={aba} emFoco={ideias.filter((i) => i.escolha === 'foco').length} aoGravar={carregar} />;
  }
  return <Lista ideias={ideias} />;
}

// ─────────────────────────────────────────────────────────── lista de cards

function Lista({ ideias }: { ideias: Ideia[] }) {
  const [grupo, setGrupo] = useState('');
  const [veredito, setVeredito] = useState('');
  const [escolha, setEscolha] = useState('');

  const grupos = useMemo(() => [...new Set(ideias.map((i) => i.grupo))], [ideias]);
  const vereditos = useMemo(() => [...new Set(ideias.map((i) => i.veredito))], [ideias]);
  const emFoco = ideias.filter((i) => i.escolha === 'foco').length;
  const semEscolha = ideias.filter((i) => i.escolha === null).length;

  const visiveis = ideias.filter((i) =>
    (!grupo || i.grupo === grupo)
    && (!veredito || i.veredito === veredito)
    && (!escolha || (escolha === 'sem' ? i.escolha === null : i.escolha === escolha)));

  const campo = 'min-h-[44px] border border-outline/30 bg-surface-container px-2 text-[13px] text-on-surface '
    + 'focus-visible:outline focus-visible:outline-2 focus-visible:outline-action';

  return (
    <div className="space-y-4">
      <dl className="grid grid-cols-3 gap-2 max-w-2xl">
        <Tile rotulo="Ideias" valor={String(ideias.length)} />
        <Tile rotulo="Em foco" valor={String(emFoco)} tom={emFoco > FOCO_DEMAIS ? 'atencao' : emFoco > 0 ? 'bom' : 'neutro'} nota="escolha tua" />
        <Tile rotulo="Sem escolha" valor={String(semEscolha)} de={{ feito: ideias.length - semEscolha, total: ideias.length }} nota="abre a ficha para escolher" />
      </dl>

      <ComoLer>
        <p>Todas as ideias do Agente de Receita, com a ficha completa de cada uma. Abre a ficha para escolher o que a casa foca, deixa para depois ou descarta.</p>
        <p><strong className="font-semibold text-on-surface">A conta de cada card é hipótese</strong>, salvo quando o texto diz “medido”. Por isso ela aparece como texto e nunca é somada.</p>
        <p>Dentro da ficha estão os <strong className="font-semibold text-on-surface">passos</strong>: o que precisa ser feito, quem faz e em que estado está. Passo “sem data” é passo sem data combinada.</p>
      </ComoLer>

      {emFoco > FOCO_DEMAIS && (
        <Aviso tom="warning">
          {emFoco} ideias em foco ao mesmo tempo. A casa já se perdeu por abrir frente demais: vale conferir se
          alguma pode ir para “depois”.
        </Aviso>
      )}

      <div className="flex flex-wrap gap-2">
        <label className="flex flex-col gap-1 font-mono text-[9px] uppercase tracking-wider text-muted">
          Grupo
          <select value={grupo} onChange={(e) => setGrupo(e.target.value)} className={campo}>
            <option value="">todos os grupos</option>
            {grupos.map((g) => <option key={g} value={g}>{g}</option>)}
          </select>
        </label>
        <label className="flex flex-col gap-1 font-mono text-[9px] uppercase tracking-wider text-muted">
          Veredito do Receita
          <select value={veredito} onChange={(e) => setVeredito(e.target.value)} className={campo}>
            <option value="">todos</option>
            {vereditos.map((v) => <option key={v} value={v}>{VEREDITO[v]?.rotulo ?? v}</option>)}
          </select>
        </label>
        <label className="flex flex-col gap-1 font-mono text-[9px] uppercase tracking-wider text-muted">
          Escolha do dono
          <select value={escolha} onChange={(e) => setEscolha(e.target.value)} className={campo}>
            <option value="">todas</option>
            <option value="foco">em foco</option>
            <option value="depois">para depois</option>
            <option value="nao">descartadas</option>
            <option value="sem">sem escolha</option>
          </select>
        </label>
      </div>

      {visiveis.length === 0 ? (
        <Aviso tom="warning">Nenhuma ideia com esse filtro. As {ideias.length} continuam lá: é o filtro que não achou.</Aviso>
      ) : (
        <ul className="grid md:grid-cols-2 xl:grid-cols-3 gap-3">
          {visiveis.map((i) => (
            <li key={i.slug}>
              <a href={`#/receita/ideias/${encodeURIComponent(i.slug)}`}
                 className="flex h-full flex-col gap-2 border border-outline/15 bg-surface-container p-4 hover:bg-surface-high focus-visible:outline focus-visible:outline-2 focus-visible:outline-action">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-mono text-[10px] uppercase tracking-wider text-muted tabular-nums">{i.codigo}</span>
                  <Selo classe={VEREDITO[i.veredito]?.classe}>{VEREDITO[i.veredito]?.rotulo ?? i.veredito}</Selo>
                  {i.escolha && <Selo classe={ESCOLHA[i.escolha].classe}>{ESCOLHA[i.escolha].rotulo}</Selo>}
                </div>
                <h3 className="font-serif text-base font-semibold text-on-surface">{i.titulo}</h3>
                <p className="text-[13px] text-on-surface-variant">{i.resumo}</p>
                <dl className="mt-auto space-y-1 border-t border-outline/10 pt-2 text-[12px]">
                  <Linha rotulo="Conta">{i.conta ?? 'não medida'}</Linha>
                  <Linha rotulo="Dias até o primeiro real">{i.dias ?? 'não estimado'}</Linha>
                  {i.passos.length > 0 && <LinhaProximo passos={i.passos} />}
                </dl>
                <span className="font-mono text-[9px] uppercase tracking-wider text-muted">{i.grupo}</span>
              </a>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

// ─────────────────────────────────────────────────────────── ficha completa

function Ficha({ ideia, aba, emFoco, aoGravar }: { ideia: Ideia; aba: string | null; emFoco: number; aoGravar: () => PromiseLike<unknown> }) {
  const [nota, setNota] = useState(ideia.escolha_nota ?? '');
  const [gravando, setGravando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const [pacotes, setPacotes] = useState<{ slug: string; titulo: string }[]>([]);
  const [okGravando, setOkGravando] = useState<ReadonlySet<string>>(new Set());
  const [erroOk, setErroOk] = useState<string | null>(null);
  const topo = useRef<HTMLDivElement>(null);
  // O papel vem do banco (iam.users, pela RPC do AuthContext). Os dois nomes são os que `is_super_admin()` aceita.
  const { role } = useAuth();
  const podeOk = role === 'super_admin' || role === 'founder';

  // Abrir a ficha a partir de um card lá embaixo deixaria a tela no meio do texto.
  useEffect(() => {
    topo.current?.scrollIntoView({ block: 'start' });
    setNota(ideia.escolha_nota ?? '');
    setErro(null);
    setErroOk(null);
  }, [ideia.slug]);

  // Pacotes que detalham esta ideia (225). Quem liga os dois é a carga dos pacotes, na coluna `ideias`.
  // Se a consulta falhar, a ficha continua inteira: só não aparece o atalho.
  useEffect(() => {
    let vivo = true;
    setPacotes([]);
    supabase.from('v_receita_pacotes').select('slug, titulo').contains('ideias', JSON.stringify([{ slug: ideia.slug }]))
      .order('ordem').then(({ data }) => { if (vivo) setPacotes((data ?? []) as { slug: string; titulo: string }[]); });
    return () => { vivo = false; };
  }, [ideia.slug]);

  const escolher = async (valor: Escolha | null) => {
    setGravando(true);
    setErro(null);
    const { error } = await supabase.rpc('rpc_receita_escolher_ideia',
      { p_slug: ideia.slug, p_escolha: valor, p_nota: valor ? nota : null });
    if (error) setErro(error.message); else await aoGravar();
    setGravando(false);
  };

  const darOk = async (chave: string, ok: boolean) => {
    // Cada chave trava só o próprio botão: o dono dá ok em várias peças em seguida, sem esperar a anterior.
    setOkGravando((s) => new Set(s).add(chave));
    setErroOk(null);
    const { error } = await supabase.rpc('rpc_receita_dar_ok', { p_slug: ideia.slug, p_chave: chave, p_ok: ok });
    if (error) setErroOk(error.message); else await aoGravar();
    setOkGravando((s) => { const n = new Set(s); n.delete(chave); return n; });
  };
  const oks = ideia.oks ?? [];
  const oferecidos = itensComOk(ideia.painel);

  const botao = 'min-h-[44px] border px-3 font-mono text-[10px] uppercase tracking-wider disabled:opacity-50 '
    + 'focus-visible:outline focus-visible:outline-2 focus-visible:outline-action';
  const viraQuarto = ideia.escolha !== 'foco' && emFoco >= FOCO_DEMAIS;

  const feitos = ideia.passos.filter((p) => p.estado === 'feito').length;
  const painel = ideia.painel;
  // Risco fica fixo em cima de todas as abas (R-046). Sem painel, vale a linha da ficha que começa por "Risco".
  const riscos = painel?.riscos ?? riscosDaFicha(ideia.secoes);
  const base = `#/receita/ideias/${encodeURIComponent(ideia.slug)}`;

  const fatosEEscolha = (
    <div className="space-y-5">
      <dl className="grid md:grid-cols-2 gap-3">
        <Fato rotulo="Conta (hipótese, salvo se disser medido)">{ideia.conta ?? 'não medida'}</Fato>
        <Fato rotulo="Dias até o primeiro real">{ideia.dias ?? 'não estimado'}</Fato>
        <Fato rotulo="Prova">{ideia.prova ?? 'sem prova registrada'}</Fato>
        <Fato rotulo="Onde está escrito">{ideia.origem ?? 'sem origem registrada'}</Fato>
      </dl>

      {pacotes.length > 0 && (
        <p className="text-[13px] text-on-surface-variant">
          O detalhe desta ideia está {pacotes.length === 1 ? 'no pacote' : 'nos pacotes'}:{' '}
          {pacotes.map((p, k) => (
            <span key={p.slug}>
              {k > 0 && ' · '}
              <a href={`#/receita/pacotes/${encodeURIComponent(p.slug)}`}
                 className="underline hover:text-on-surface focus-visible:outline focus-visible:outline-2 focus-visible:outline-action">
                {p.titulo}
              </a>
            </span>
          ))}
        </p>
      )}

      {painel && <Escrita secoes={ideia.secoes} />}

      <section aria-labelledby="titulo-escolha" className="border border-outline/30 bg-surface-container p-4 space-y-3">
        <div className="flex items-center gap-2">
          <Crosshair className="w-3.5 h-3.5 text-secondary" aria-hidden="true" />
          <h3 id="titulo-escolha" className="font-mono text-[10px] uppercase tracking-[0.2em] text-secondary">A escolha do dono</h3>
        </div>

        <p className="text-[13px] text-on-surface-variant" role="status">
          {ideia.escolha && ideia.escolha_em
            ? <>Marcada como <strong className="font-semibold text-on-surface">{ESCOLHA[ideia.escolha].rotulo}</strong> por {ideia.escolha_por} em <span className="tabular-nums">{quando(ideia.escolha_em)}</span>.{ideia.escolha_nota && <> Nota: “{ideia.escolha_nota}”.</>}</>
            : 'Ainda sem escolha.'}
        </p>

        {viraQuarto && (
          <p className="text-[12px] text-warning">
            Já há {emFoco} ideias em foco. Esta seria mais uma.
          </p>
        )}

        <label className="flex flex-col gap-1 font-mono text-[9px] uppercase tracking-wider text-muted">
          Nota (opcional; é gravada junto com a escolha)
          <textarea value={nota} onChange={(e) => setNota(e.target.value)} rows={2} maxLength={500}
                    className="border border-outline/30 bg-surface p-2 font-sans text-[13px] normal-case tracking-normal text-on-surface focus-visible:outline focus-visible:outline-2 focus-visible:outline-action" />
        </label>

        <div className="flex flex-wrap gap-2">
          {(Object.keys(ESCOLHA) as Escolha[]).map((e) => (
            <button key={e} type="button" disabled={gravando} aria-pressed={ideia.escolha === e}
                    onClick={() => escolher(e)}
                    className={`${botao} ${ideia.escolha === e ? ESCOLHA[e].classe : 'border-outline/30 text-on-surface hover:bg-surface-highest'}`}>
              {ESCOLHA[e].botao}
            </button>
          ))}
          {ideia.escolha && (
            <button type="button" disabled={gravando} onClick={() => escolher(null)}
                    className={`${botao} border-transparent text-muted underline hover:text-on-surface`}>
              Limpar a escolha
            </button>
          )}
        </div>

        {gravando && <p className="font-mono text-[10px] uppercase tracking-wider text-muted" role="status">gravando…</p>}
        {erro && (
          <p className="flex items-start gap-2 text-[13px] text-danger" role="alert">
            <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" aria-hidden="true" />
            <span>A escolha não foi gravada: {erro}. O que aparece acima é o que está no banco.</span>
          </p>
        )}
      </section>
    </div>
  );

  // As abas: o andamento primeiro; depois as do painel (ou uma por seção da ficha); por último a ficha e a escolha.
  const abas: { id: string; nome: string; conta: string; corpo: React.ReactNode }[] = [
    { id: 'anda', nome: 'O que anda', corpo: <Passos passos={ideia.passos} oferecidos={oferecidos} oks={oks} base={base} />,
      conta: ideia.passos.length ? `${feitos} de ${ideia.passos.length} feitos` : 'sem passos' },
    ...(painel
      ? painel.abas.map((a) => ({ id: a.id, nome: a.nome, conta: a.conta, corpo: <AbaDoPainel aba={a} /> }))
      : ideia.secoes.map((s, k) => ({
          id: `s${k + 1}`, nome: NOME_CURTO[s.titulo] ?? s.titulo, corpo: <Escrita secoes={[s]} />,
          conta: `${s.itens.length} ${s.itens.length === 1 ? 'ponto' : 'pontos'}`,
        }))),
    { id: 'ficha', nome: painel ? 'Ficha e escolha' : 'Números e escolha', corpo: fatosEEscolha,
      conta: ideia.escolha ? ESCOLHA[ideia.escolha].rotulo : 'sem escolha' },
  ];
  const atual = abas.find((a) => a.id === aba) ?? abas[0];

  return (
    <div ref={topo} className="space-y-5">
      <Voltar />

      <div className="space-y-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-mono text-[10px] uppercase tracking-wider text-muted tabular-nums">{ideia.codigo}</span>
          <Selo classe={VEREDITO[ideia.veredito]?.classe}>{VEREDITO[ideia.veredito]?.rotulo ?? ideia.veredito}</Selo>
          {ideia.escolha && <Selo classe={ESCOLHA[ideia.escolha].classe}>{ESCOLHA[ideia.escolha].rotulo}</Selo>}
          <span className="font-mono text-[9px] uppercase tracking-wider text-muted">{ideia.grupo}</span>
        </div>
        <h2 className="font-serif text-2xl text-on-surface">{ideia.titulo}</h2>
        <p className="text-[14px] text-on-surface-variant max-w-3xl">{ideia.resumo}</p>
      </div>

      <Riscos riscos={riscos} />

      <div className="space-y-4">
        <nav aria-label="Partes da ideia" className="grid grid-cols-[repeat(auto-fit,minmax(124px,1fr))] border-b-2 border-outline-strong">
          {abas.map((a) => (
            <a key={a.id} href={`${base}/${a.id}`} aria-current={a.id === atual.id ? 'page' : undefined}
               className={'flex min-h-[44px] flex-col gap-0.5 border border-b-0 px-2.5 py-2 '
                 + 'focus-visible:outline focus-visible:outline-2 focus-visible:outline-action '
                 + (a.id === atual.id ? 'border-outline-strong bg-surface-container' : 'border-transparent hover:bg-surface-container')}>
              <span className={`text-[13px] font-semibold leading-tight ${a.id === atual.id ? 'text-action' : 'text-on-surface'}`}>{a.nome}</span>
              <span className="text-[11px] tabular-nums text-muted">{a.conta}</span>
            </a>
          ))}
        </nav>
        {erroOk && (
          <p className="flex items-start gap-2 text-[13px] text-danger" role="alert">
            <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" aria-hidden="true" />
            <span>O ok não foi gravado: {erroOk}. O que aparece abaixo é o que está no banco.</span>
          </p>
        )}
        <OkContexto.Provider value={{ oks, pode: podeOk, gravando: okGravando, dar: darOk }}>
          {atual.corpo}
        </OkContexto.Provider>
      </div>

      <p className="font-mono text-[9px] uppercase tracking-wider text-muted tabular-nums">
        ficha carregada em {quando(ideia.atualizado_em)}{painel?.atualizado_em ? ` · painel gravado em ${quando(painel.atualizado_em)}` : ''}
      </p>
      <Voltar />
    </div>
  );
}

// O texto da ficha, seção por seção, como a carga gravou: parágrafo e lista.
function Escrita({ secoes }: { secoes: SecaoFicha[] }) {
  return (
    <div className="space-y-5">
      {secoes.map((s) => (
        <section key={s.titulo}>
          <div className="flex items-center gap-3 mb-2">
            <Lightbulb className="w-3.5 h-3.5 text-secondary" aria-hidden="true" />
            <h3 className="font-mono text-[10px] uppercase tracking-[0.2em] text-secondary">{s.titulo}</h3>
            <span className="h-px flex-1 bg-outline/15" />
          </div>
          <div className="space-y-2 max-w-3xl text-[14px] leading-relaxed text-on-surface">
            {agrupar(s.itens).map((bloco, k) => bloco.tipo === 'li'
              ? <ul key={k} className="list-disc pl-5 space-y-1">{bloco.textos.map((t, j) => <li key={j}>{t}</li>)}</ul>
              : <p key={k}>{bloco.textos[0]}</p>)}
          </div>
        </section>
      ))}
    </div>
  );
}

// Os títulos das seções são frases; na aba cabe um nome curto. Título que a tela não conhece aparece como veio.
const NOME_CURTO: Record<string, string> = {
  'O que é': 'O que é', 'Quem paga e como': 'Quem paga', 'De onde veio e que prova tem': 'Que prova tem',
  'A conta': 'A conta', 'O que a casa já tem': 'O que já temos', 'O que trava': 'O que trava',
  'Teste e critério de morte': 'Teste', 'O que preciso do dono': 'O que falta de ti',
};

const riscosDaFicha = (secoes: SecaoFicha[]): Risco[] => secoes.flatMap((s) => s.itens)
  .filter((i) => /^risco\b/i.test(i.texto))
  .map((i): Risco => {
    const k = i.texto.indexOf(':');
    return { tom: 'ruim', titulo: k > 0 ? i.texto.slice(0, k) : 'Risco', texto: k > 0 ? i.texto.slice(k + 1).trim() : i.texto };
  });

// ─────────────────────────────────────────────────────────── os passos da ideia

function LinhaProximo({ passos }: { passos: Passo[] }) {
  const p = proximoPasso(passos);
  const feitos = passos.filter((x) => x.estado === 'feito').length;
  return (
    <Linha rotulo={`Próximo passo · ${feitos} de ${passos.length} feitos`}>
      {p ? <><strong className="font-semibold">{quemFaz(p.quem)}:</strong> {p.texto}</> : 'todos feitos'}
    </Linha>
  );
}

// O QUADRO: quatro colunas que se arrumam pelo estado gravado de cada passo e pelo ok do dono. Não há arrastar
// aqui: quem muda o estado do passo é o Receita, pela carga; o ok se dá no cartão do item, na aba do painel, e
// faz nascer um cartão na fila dos agentes. Passo de sim ou não com botão próprio ainda não existe: os passos
// do dono de hoje pedem resposta escrita.
const LARGURA_COLUNA = 'min-w-[230px] flex-1';

function CartaoLiberado({ item, ok }: { item: ItemComOk; ok: Ok }) {
  return (
    <li className="space-y-1.5 p-3">
      <p className="text-[13px] font-semibold text-on-surface">{item.fila}</p>
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-on-surface-variant">
        {item.quem && <Selo>{item.quem}</Selo>}
        <Selo classe={ESTADO_PASSO.feito.classe}>ok do dono em {diaDoOk(ok.em)}</Selo>
        {item.condicao && <Selo classe={ESTADO_PASSO.travado.classe}>{item.condicao}</Selo>}
      </div>
    </li>
  );
}

function Cartao({ p, hoje, comQuem = true }: { p: Passo; hoje: string; comQuem?: boolean }) {
  const falta = p.prazo && p.estado !== 'feito' ? diasAte(p.prazo, hoje) : null;
  return (
    <li className="space-y-1.5 p-3">
      <p className={`text-[13px] font-semibold ${p.estado === 'feito' ? 'text-on-surface-variant' : 'text-on-surface'}`}>{p.texto}</p>
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-on-surface-variant">
        {comQuem && <Selo>{quemFaz(p.quem)}</Selo>}
        {p.estado === 'travado' && <Selo classe={ESTADO_PASSO.travado.classe}>travado</Selo>}
        {p.estado === 'feito' && p.feito_em
          ? <span className="tabular-nums">feito em {diaEscrito(p.feito_em)}</span>
          : p.prazo && falta !== null
            ? <span className={`tabular-nums ${falta < 0 ? 'text-danger' : ''}`}>até {diaEscrito(p.prazo)} ({emDias(falta)})</span>
            : <span>sem data</span>}
      </div>
      {p.nota && <p className="text-[12px] text-muted">{p.nota}</p>}
    </li>
  );
}

function Passos({ passos, oferecidos, oks, base }: { passos: Passo[]; oferecidos: ItemComOk[]; oks: Ok[]; base: string }) {
  const hoje = hojeBrt();
  // Item oferecido que já tem o ok do dono: vira cartão na fila dos agentes.
  const liberados = oferecidos.flatMap((item) => {
    const ok = oks.find((o) => o.chave === item.chave);
    return ok ? [{ item, ok }] : [];
  });
  const abasDoOk = [...new Map(oferecidos.map((i) => [i.aba.id, i.aba])).values()];
  const feitos = passos.filter((p) => p.estado === 'feito');
  const abertos = passos.filter((p) => p.estado !== 'feito');
  const teus = abertos.filter((p) => p.quem === 'dono');
  const andando = abertos.filter((p) => p.quem !== 'dono' && p.estado === 'fazendo');
  const fila = abertos.filter((p) => p.quem !== 'dono' && p.estado !== 'fazendo');
  const proximo = proximoPasso(passos);
  // Em quem a ideia está parada: quantos passos abertos cada um tem, na ordem em que aparecem.
  const porQuem = abertos.reduce<Record<string, number>>((m, p) => ({ ...m, [p.quem]: (m[p.quem] ?? 0) + 1 }), {});
  const gravado = passos.reduce<string | null>((m, p) => (m === null || p.atualizado_em > m ? p.atualizado_em : m), null);

  return (
    <section aria-labelledby="titulo-passos" className="space-y-3">
      <div className="flex items-center gap-3">
        <ListChecks className="w-3.5 h-3.5 text-secondary" aria-hidden="true" />
        <h3 id="titulo-passos" className="font-mono text-[10px] uppercase tracking-[0.2em] text-secondary">O que anda e o que espera a tua palavra</h3>
        <span className="h-px flex-1 bg-outline/15" />
      </div>

      {passos.length === 0 ? (
        <p className="max-w-3xl text-[13px] text-on-surface-variant">
          Esta ideia ainda não tem passos escritos. Eles entram quando a ideia for puxada: marca “foco” na última aba,
          ou pede ao Agente de Receita.
        </p>
      ) : (
        <>
          <div className="max-w-3xl space-y-2">
            <Barra feito={feitos.length} total={passos.length} rotulo="Passos feitos" tom={feitos.length === passos.length ? 'bom' : 'neutro'} />
            {proximo && (
              <p className="text-[13px] text-on-surface">
                <strong className="font-semibold">Próximo:</strong> {proximo.texto}{' '}
                <span className="text-on-surface-variant">({quemFaz(proximo.quem)})</span>
              </p>
            )}
          </div>
          {abertos.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5 text-[12px] text-on-surface-variant">
              <span>Em aberto, por quem faz:</span>
              {Object.entries(porQuem).map(([q, n]) => (
                <Selo key={q} classe={q === 'dono' ? ESTADO_PASSO.travado.classe : undefined}>{quemFaz(q)} {n}</Selo>
              ))}
            </div>
          )}

          <Quadro rotulo="Andamento dos passos">
            <Coluna titulo="Espera a tua palavra" n={teus.length} tom="atencao" largura={LARGURA_COLUNA} vazio="nada espera por ti">
              {teus.map((p) => <Cartao key={p.ordem} p={p} hoje={hoje} comQuem={false} />)}
            </Coluna>
            <Coluna titulo="Na fila dos agentes" n={fila.length + liberados.length} largura={LARGURA_COLUNA} vazio="fila vazia">
              {fila.map((p) => <Cartao key={p.ordem} p={p} hoje={hoje} />)}
              {liberados.map(({ item, ok }) => <CartaoLiberado key={item.chave} item={item} ok={ok} />)}
            </Coluna>
            <Coluna titulo="Em andamento" n={andando.length} largura={LARGURA_COLUNA} vazio="nada em andamento">
              {andando.map((p) => <Cartao key={p.ordem} p={p} hoje={hoje} />)}
            </Coluna>
            <Coluna titulo="Já temos" n={feitos.length} tom="bom" largura={LARGURA_COLUNA} vazio="nada feito ainda">
              {feitos.map((p) => <Cartao key={p.ordem} p={p} hoje={hoje} />)}
            </Coluna>
          </Quadro>

          {oferecidos.length > 0 && (
            <p className="max-w-3xl text-[13px] text-on-surface-variant">
              <strong className="font-semibold tabular-nums text-on-surface">{liberados.length} de {oferecidos.length}</strong>{' '}
              itens com o ok do dono. Os botões estão em{' '}
              {abasDoOk.map((a, k) => (
                <span key={a.id}>
                  {k > 0 && ' e '}
                  <a href={`${base}/${a.id}`} className="underline hover:text-on-surface focus-visible:outline focus-visible:outline-2 focus-visible:outline-action">“{a.nome}”</a>
                </span>
              ))}
              . O ok registra a decisão e libera o agente; o que sai da casa, move dinheiro ou cria cadastro continua
              pedindo a palavra do dono no canal de cada um.
            </p>
          )}

          <p className="font-mono text-[9px] uppercase tracking-wider text-muted tabular-nums">
            passos gravados pelo Receita{gravado ? ` em ${quando(gravado)}` : ''} · a coluna vem do estado gravado e do ok do dono; ninguém arrasta cartão
          </p>

          <ComoLer titulo="Ver os passos em lista, na ordem">
            <ol className="divide-y divide-outline/10 border border-outline/15 bg-surface-container">
              {passos.map((p) => {
                const falta = p.prazo && p.estado !== 'feito' ? diasAte(p.prazo, hoje) : null;
                return (
                  <li key={p.ordem} className="flex gap-3 p-3">
                    <span className="w-5 shrink-0 pt-0.5 text-right font-mono text-[11px] tabular-nums text-muted">{p.ordem}</span>
                    <div className="min-w-0 flex-1 space-y-1">
                      <p className={`text-[14px] ${p.estado === 'feito' ? 'text-on-surface-variant' : 'text-on-surface'}`}>{p.texto}</p>
                      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px] text-on-surface-variant">
                        <Selo classe={ESTADO_PASSO[p.estado]?.classe}>{ESTADO_PASSO[p.estado]?.rotulo ?? p.estado}</Selo>
                        <span>{quemFaz(p.quem)}</span>
                        {p.estado === 'feito' && p.feito_em
                          ? <span className="tabular-nums">feito em {diaEscrito(p.feito_em)}</span>
                          : p.prazo && falta !== null
                            ? <span className={`tabular-nums ${falta < 0 ? 'text-danger' : ''}`}>até {diaEscrito(p.prazo)} ({emDias(falta)})</span>
                            : <span>sem data</span>}
                      </div>
                      {p.nota && <p className="text-[12px] text-muted">{p.nota}</p>}
                    </div>
                  </li>
                );
              })}
            </ol>
          </ComoLer>
        </>
      )}
    </section>
  );
}

// Itens `li` seguidos viram uma lista só; parágrafo fica sozinho.
function agrupar(itens: Item[]): { tipo: 'p' | 'li'; textos: string[] }[] {
  const blocos: { tipo: 'p' | 'li'; textos: string[] }[] = [];
  for (const it of itens) {
    const ultimo = blocos[blocos.length - 1];
    if (it.tipo === 'li' && ultimo?.tipo === 'li') ultimo.textos.push(it.texto);
    else blocos.push({ tipo: it.tipo, textos: [it.texto] });
  }
  return blocos;
}

// ─────────────────────────────────────────────────────────── peças pequenas

function Voltar() {
  return (
    <a href="#/receita/ideias"
       className="inline-flex min-h-[44px] items-center gap-2 font-mono text-[10px] uppercase tracking-wider text-on-surface-variant hover:text-on-surface focus-visible:outline focus-visible:outline-2 focus-visible:outline-action">
      <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" /> Todas as ideias
    </a>
  );
}

function Selo({ classe, children }: { classe?: string; children: React.ReactNode }) {
  return (
    <span className={`border px-1.5 py-0.5 font-mono text-[9px] uppercase tracking-wider ${classe ?? 'border-outline/30 text-muted'}`}>
      {children}
    </span>
  );
}

function Linha({ rotulo, children }: { rotulo: string; children: React.ReactNode }) {
  return (
    <div>
      <dt className="font-mono text-[9px] uppercase tracking-wider text-muted">{rotulo}</dt>
      <dd className="text-on-surface">{children}</dd>
    </div>
  );
}

function Fato({ rotulo, children }: { rotulo: string; children: React.ReactNode }) {
  return (
    <div className="border border-outline/15 bg-surface-container p-3">
      <dt className="font-mono text-[9px] uppercase tracking-wider text-muted">{rotulo}</dt>
      <dd className="mt-1 text-[13px] text-on-surface">{children}</dd>
    </div>
  );
}

export function Aviso({ tom, children }: { tom: 'warning' | 'danger'; children: React.ReactNode }) {
  const classe = tom === 'danger' ? 'border-danger/30 bg-danger/5 text-danger' : 'border-outline/20 bg-surface-container text-muted';
  return (
    <div className={`flex items-start gap-2 border p-3 text-[13px] ${classe}`}>
      <AlertTriangle className={`w-4 h-4 mt-0.5 shrink-0 ${tom === 'danger' ? '' : 'text-warning'}`} aria-hidden="true" />
      <span>{children}</span>
    </div>
  );
}

export function Carregando() {
  return <div className="border border-outline/15 bg-surface-container p-3 font-mono text-[10px] uppercase tracking-wider text-muted">lendo…</div>;
}
