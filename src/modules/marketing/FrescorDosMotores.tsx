import { useEffect, useRef, useState } from 'react';
import { Radio, RefreshCw } from 'lucide-react';
import {
  espelhoMotoresEstado, pedirColetaPulso, estadoColetaPulso,
  CADENCIA_PULSO, CADENCIA_PULSO_DESDE,
  type EstadoEspelho, type EstadoColeta,
} from '../../lib/espelhoMotores';
import { hojeBrasilia } from '../../lib/datas';

// FRESCOR DOS MOTORES — de quando é o número que a tela está mostrando.
//
// De onde vem: o dono, 27/11/2026 — *"não sei se o pulso é atualizado, o limelight, e o polapetit"*
// e, logo depois, *"clico em cada app para atualizar, não é nada automático"*. As duas frases juntas
// dizem o problema inteiro: a coleta dos motores é manual, e o painel não dizia de QUANDO era o dado.
// Número velho e número novo têm exatamente a mesma cara.
//
// Medido em 27/11, às 14h33, para provar que a faixa precisa existir: Pulso, Limelight e Polá com
// dado de 27/11; **blogs parados em 24/11, três dias**. Nada na tela dizia isso.
//
// POR QUE A DATA VEM DO ESPELHO E NÃO DE UM CAMPO "ÚLTIMA COLETA": campo de coleta diz quando o robô
// RODOU; o dia mais novo do espelho diz até quando ele TROUXE dado. Rodada que roda e não traz nada
// marcaria o campo e deixaria a tela verde — que é o oposto do que esta faixa serve para evitar.
//
// A FAIXA PASSOU A PODER PEDIR COLETA — a um motor, o Pulso (01/12/2026). Pedido mandado aos quatro
// em 27/11; o Pulso respondeu primeiro, com um endereço e, o que importa, com O TETO NO SERVIDOR
// DELES: `pedir_coleta_pulso` aceita um pedido a cada 15 minutos. A chave continua sendo a pública de
// leitura, nenhum segredo de motor entra aqui (R-042).
//
// O BOTÃO MORA AQUI, E NÃO NA SETINHA DA PÁGINA, de propósito. A setinha relê o que o banco já tem —
// é instantânea e nunca falha por cota. Pedir coleta é outra coisa: leva de 5 a 8 minutos, bate em
// Graph, TikTok e YouTube, e tem teto. Juntar as duas num clique só faria a pessoa pagar o caro
// quando queria o barato, e, pior, ensinaria que a setinha às vezes demora 8 minutos. Então ficam
// lado a lado: a setinha relê, este botão vai buscar — e ele fica exatamente onde a tela diz que o
// dado está velho, que é onde a pergunta nasce.
//
// Os outros três ainda não têm endereço: Limelight espera o portão no canal deles (lá a coleta bate
// na MESMA cota da publicação, e porta aberta derrubaria a publicação), Polá e Blogs nem isso.

// FONTE DE COLETA E FONTE DE EVENTO NÃO SE LEEM IGUAL (27/11/2026, arbitragem do Geral com o estado
// dos Blogs). Num motor que COLETA, dia sem linha é robô que não rodou — e a faixa está certa em
// acender. Nos blogs a leitura chega por EVENTO, de quem abre a página: dia sem linha quer dizer
// **ninguém leu**, não medidor parado. Pintar isso de amarelo manda consertar o que não está
// quebrado, que é o erro que esta casa já pagou. Então a frase muda com o tipo da fonte, e os blogs
// só sairão do "não sei dizer" quando tiverem um sinal de medidor vivo — pedido feito a eles hoje.
type Motor = {
  nome: string; dia: string | null; estado: EstadoEspelho | 'vazio'; detalhe?: string;
  /** 'coleta' = robô vai buscar; 'evento' = o dado chega quando alguém lê. */
  tipo: 'coleta' | 'evento';
};

const diasEntre = (a: string, b: string) =>
  Math.round((Date.parse(b + 'T12:00:00Z') - Date.parse(a + 'T12:00:00Z')) / 86400000);

/** Quantos dias de atraso ainda são normais para cada motor. Não é palpite: é a cadência que cada um
 *  tem hoje. Blog publica e mede devagar; rede social muda todo dia. */
const TOLERANCIA: Record<string, number> = { Pulso: 1, Limelight: 1, 'Polá Petit': 2, Blogs: 2 };

export default function FrescorDosMotores(
  { recarga = 0, onColetado }: { recarga?: number; onColetado?: () => void },
) {
  const [motores, setMotores] = useState<Motor[] | null>(null);

  useEffect(() => {
    const maisNovo = <T extends { dia: string }>(r: { linhas: T[]; estado: EstadoEspelho; detalhe?: string }): Omit<Motor, 'nome' | 'tipo'> => {
      if (r.estado !== 'ok') return { dia: null, estado: r.estado, detalhe: r.detalhe };
      if (r.linhas.length === 0) return { dia: null, estado: 'vazio' };
      return { dia: r.linhas.reduce((a, l) => (l.dia > a ? l.dia : a), r.linhas[0].dia), estado: 'ok' };
    };
    Promise.all([
      espelhoMotoresEstado.pulsoLeiturasDias().then((r) => ({ nome: 'Pulso', tipo: 'coleta' as const, ...maisNovo(r) })),
      espelhoMotoresEstado.limelightPubDias().then((r) => ({ nome: 'Limelight', tipo: 'coleta' as const, ...maisNovo(r) })),
      espelhoMotoresEstado.polaPetitDias().then((r) => ({ nome: 'Polá Petit', tipo: 'coleta' as const, ...maisNovo(r) })),
      espelhoMotoresEstado.blogsDias().then((r) => ({ nome: 'Blogs', tipo: 'evento' as const, ...maisNovo(r) })),
    ]).then(setMotores).catch(() => setMotores([]));
  }, [recarga]);

  const hoje = hojeBrasilia();

  return (
    <section className="border border-outline/15 bg-surface-container px-4 py-2.5 mb-3">
      <div className="flex items-center gap-3 flex-wrap">
        <Radio className="w-3.5 h-3.5 text-secondary shrink-0" />
        <span className="font-mono text-[10px] uppercase tracking-widest text-secondary">de quando é o dado</span>
        {motores == null ? (
          <span className="text-xs text-muted animate-pulse">medindo…</span>
        ) : motores.length === 0 ? (
          <span className="text-xs text-muted">não consegui ler os espelhos</span>
        ) : motores.map((m) => {
          const atraso = m.dia ? diasEntre(m.dia, hoje) : null;
          const evento = m.tipo === 'evento';
          const tarde = !evento && atraso != null && atraso > (TOLERANCIA[m.nome] ?? 1);
          const dm = m.dia ? `${m.dia.slice(8, 10)}/${m.dia.slice(5, 7)}` : '';
          return (
            <span key={m.nome} className="text-xs text-on-surface-variant">
              <span className="inline-block w-2 h-2 mr-1.5 align-[0px] rounded-full"
                style={{ background: m.dia == null ? 'var(--color-error)' : tarde ? 'var(--color-warning)' : evento && (atraso ?? 0) > 1 ? 'var(--color-muted)' : 'var(--color-success)' }} />
              <b className="text-on-surface font-medium">{m.nome}</b>{' '}
              {m.dia == null
                ? <span className="text-error">{m.estado === 'vazio' ? 'sem dado nenhum' : `não consegui ler${m.detalhe ? `: ${m.detalhe}` : ''}`}</span>
                : evento
                ? <span title="a leitura de blog chega por evento: dia sem linha é dia sem leitor, não medidor parado">
                    {atraso === 0 ? 'leitura hoje' : atraso === 1 ? 'leitura ontem' : `sem leitura desde ${dm}`}
                  </span>
                : atraso === 0 ? 'hoje'
                : atraso === 1 ? 'ontem'
                : <span className="text-warning">há {atraso} dias ({dm})</span>}
              {m.nome === 'Pulso' && <ColetaPulso onColetado={onColetado} />}
            </span>
          );
        })}
      </div>
      <div className="font-mono text-[9px] text-muted mt-1.5 leading-relaxed">
        a data é o dia mais novo que cada espelho tem, não a hora em que o robô rodou — rodada que roda e
        não traz nada deixaria a luz verde. Nos <b>Blogs</b> a leitura chega por evento, de quem abre a
        página: dia sem linha é dia sem leitor, não medidor parado, e por isso ali não acende aviso —
        falta um sinal de medidor vivo, pedido a eles em 27/11. <b>Cadência declarada pelos motores:</b>{' '}
        Pulso às {CADENCIA_PULSO} (declarada por eles em {CADENCIA_PULSO_DESDE}); Limelight às 10h,
        uma vez ao dia — entre uma rodada e a outra o
        número dele não se move, então "hoje" à tarde quer dizer "o que havia de manhã". Passe o mouse
        em cada um para ver. O botão <b>coletar</b> do Pulso vai buscar agora (5 a 8 min, um pedido a
        cada 15 min pelo teto do servidor deles) e a página relê sozinha ao terminar; a setinha do topo
        só relê o que o banco já tem. Os outros três ainda não têm esse botão — depende de cada motor
        abrir o endereço, pedido aos quatro em 27/11.
      </div>
    </section>
  );
}

/**
 * PEDIR AO PULSO QUE COLETE AGORA. Endereço dado pelo agente do Pulso em 01/12/2026 (migration 113
 * deles), e o teto de 15 minutos é do servidor deles — não é `if` escondido nesta tela.
 *
 * TRÊS COISAS QUE ESTE BOTÃO FAZ DE PROPÓSITO:
 *
 * 1. LÊ O ESTADO AO ABRIR, antes de qualquer clique. Coleta pedida por outra pessoa — ou pelo próprio
 *    app do Pulso — está rodando do mesmo jeito, e botão que não sabe disso convida ao clique inútil.
 * 2. DIZ QUANTO JÁ LEU, por rede, enquanto roda. São 5 a 8 minutos: barra que só gira faz a pessoa
 *    achar que travou e recarregar a página no meio.
 * 3. NÃO DIZ "PRONTO" ANTES DE A TELA TROCAR. Quando o estado vira `concluido`, a view de leituras do
 *    Pulso já saiu recalculada do lado deles — então o passo seguinte é RELER a página inteira
 *    (`onColetado`), e só aí o número muda. Dizer "coleta concluída" com a tela ainda mostrando o
 *    número velho é a mesma doença que custou o dia 27/11: rótulo novo sobre dado antigo.
 *
 * Falha fala. Teto fala. Nada aqui acende verde por não ter conseguido perguntar.
 */
function ColetaPulso({ onColetado }: { onColetado?: () => void }) {
  const [st, setSt] = useState<EstadoColeta | null>(null);
  const [pedindo, setPedindo] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const [agora, setAgora] = useState(() => Date.now());
  const rodavaAntes = useRef(false);

  // Uma leitura na abertura e, enquanto houver coleta em curso, uma a cada 25 s. Fora disso o
  // componente não pergunta nada: relógio que bate sozinho num painel aberto o dia todo custa.
  useEffect(() => {
    let vivo = true;
    const ler = async () => {
      const e = await estadoColetaPulso();
      if (!vivo) return;
      setSt(e);
      setAgora(Date.now());
      if (rodavaAntes.current && e?.estado === 'concluido') { rodavaAntes.current = false; onColetado?.(); }
      if (e?.estado === 'rodando') rodavaAntes.current = true;
    };
    ler();
    const t = setInterval(() => { if (rodavaAntes.current) ler(); }, 25000);
    return () => { vivo = false; clearInterval(t); };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const rodando = st?.estado === 'rodando' || pedindo;
  const esperaAte = st?.proximoEm ? Date.parse(st.proximoEm) : 0;

  // O RELÓGIO DO TETO ANDA SOZINHO. Conferido em produção às 18h19 de 01/12: o botão abriu escrito
  // "3 MIN" e travado, certo — e ia FICAR assim depois de os três minutos passarem, porque `agora` só
  // mudava quando havia leitura, e leitura só há enquanto a coleta roda. Botão que continua dizendo
  // "espere" depois de a espera acabar é pior que botão sem rótulo: ensina que não funciona.
  //
  // Contagem local, sem pedir nada ao Pulso, e o intervalo se desliga quando o teto vence.
  useEffect(() => {
    if (!esperaAte || esperaAte <= Date.now()) return;
    const t = setInterval(() => {
      setAgora(Date.now());
      if (Date.now() >= esperaAte) clearInterval(t);
    }, 15000);
    return () => clearInterval(t);
  }, [esperaAte]);
  const faltamMin = esperaAte > agora ? Math.ceil((esperaAte - agora) / 60000) : 0;
  const travado = !rodando && faltamMin > 0;

  const pedir = async () => {
    setPedindo(true); setErro(null);
    const r = await pedirColetaPulso();
    if (!r.ok) { setErro(r.motivo ?? 'sem motivo'); setPedindo(false); return; }
    rodavaAntes.current = true;
    const e = await estadoColetaPulso();
    setSt(e); setAgora(Date.now()); setPedindo(false);
    // `novo: false` não é erro: é o Pulso dizendo que já havia uma rodada em curso, e o certo é
    // acompanhar aquela em vez de fingir que esta começou.
    if (!r.novo && e?.estado !== 'rodando') setErro('já havia um pedido em curso');
  };

  const lidos = st?.redes
    ? Object.values(st.redes).reduce((a, r) => a + Number(r?.lidos ?? 0), 0)
    : 0;

  return (
    <>
      <button
        onClick={pedir}
        disabled={rodando || travado}
        title={
          rodando ? 'coletando agora — leva de 5 a 8 minutos; a tela relê sozinha quando terminar'
          : travado ? `o Pulso aceita um pedido a cada 15 minutos (teto do servidor deles) — faltam ${faltamMin} min`
          : 'pede ao Pulso que colete as 4 redes, os longos e os cortes agora (5 a 8 min)'
        }
        className="ml-1.5 align-[1px] inline-flex items-center gap-1 px-1.5 py-[1px] border border-outline/25 font-mono text-[9px] uppercase tracking-widest text-muted hover:text-on-surface hover:bg-surface-highest disabled:opacity-45 disabled:hover:bg-transparent transition-colors"
      >
        <RefreshCw size={9} className={rodando ? 'animate-spin' : undefined} />
        {rodando ? 'coletando' : travado ? `${faltamMin} min` : 'coletar'}
      </button>
      {rodando && lidos > 0 && (
        <span className="ml-1 font-mono text-[9px] text-muted" title={
          Object.entries(st?.redes ?? {}).map(([r, v]) => `${r}: ${v?.lidos ?? 0}`).join(' · ')
        }>
          {lidos.toLocaleString('pt-BR')} lidos
        </span>
      )}
      {erro && <span className="ml-1 text-[10px] text-error" title={erro}>não consegui pedir</span>}
    </>
  );
}
