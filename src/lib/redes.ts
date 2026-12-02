// AS REDES, NUM LUGAR SÓ (02/12/2026).
//
// De onde vem: o padrão de painel aprovado pelo dono hoje (`Cockpit/design_system/padrao-painel.md`,
// regra 6) — "as redes têm cor fixa em toda a casa, e texto nunca usa a cor da série".
//
// O QUE ESTAVA ERRADO AQUI, medido no próprio código em 02/12: este app tinha **dois** mapas de cor.
//   · `PLAT_COR` (MktCrescimento) pintava os gráficos — Facebook azul, YouTube laranja, TikTok
//     verde, Instagram rosa;
//   · `REDE_SELO` (MarketingEspelho) pintava os selos de sigla com as cores de MARCA das redes —
//     YouTube e TikTok vermelhos, Facebook azul-Meta, Instagram rosa-Instagram.
// Dois sistemas de cor no mesmo app é o que a regra 6 existe para fechar, e o Limelight e o Pulso
// tinham ainda outros dois. Quatro atribuições em três telas.
//
// A ATRIBUIÇÃO FOI FECHADA NA SAÍDA **B** PELO DONO (02/12). Houve um desvio no meio do caminho, e
// ele fica escrito porque é a lição: o padrão nasceu com a atribuição do mock (saída A), que
// invertia o que este app mostra há meses, e eu publiquei a A às 10h35 sem que ninguém tivesse
// decidido entre as duas. O Geral viu no ar, o dono escolheu B, e às 12h a tela voltou. **B é a
// atribuição que os gráficos deste app já tinham**: azul é Facebook.
//
// POR QUE ISSO IMPORTA MAIS DO QUE PARECE: cor é rótulo. Trocar a cor de uma rede reescreve, em
// silêncio, toda leitura que já foi feita — e foi exatamente o que a saída A fez por uma hora e
// meia. Por isso o que muda hoje (os selos) está dito na tela, e não só aqui.

// Os valores moram no CSS, nunca em hex solto no componente (R-014). E desde 02/12 nem o CSS
// deste app os escolhe: `--rede-*` em index.css aponta para `--digiai-rede-*`, o bloco COPIADO
// da fundação (`Cockpit/design_system/foundation/foundation.css` 1.1.0). Cor nova de rede nasce
// lá; aqui só o nome e a sigla.

export type Rede = { sigla: string; nome: string; cor: string };

export const REDES: Record<string, Rede> = {
  instagram: { sigla: 'IG', nome: 'Instagram', cor: 'var(--rede-instagram)' },
  facebook: { sigla: 'FB', nome: 'Facebook', cor: 'var(--rede-facebook)' },
  facebook_manual: { sigla: 'FB', nome: 'Facebook (à mão)', cor: 'var(--rede-facebook)' },
  youtube: { sigla: 'YT', nome: 'YouTube', cor: 'var(--rede-youtube)' },
  tiktok: { sigla: 'TT', nome: 'TikTok', cor: 'var(--rede-tiktok)' },
  kwai: { sigla: 'KW', nome: 'Kwai', cor: 'var(--rede-kwai)' },
  linkedin: { sigla: 'LI', nome: 'LinkedIn', cor: 'var(--rede-linkedin)' },
  x: { sigla: 'X', nome: 'X', cor: 'var(--rede-x)' },
  pinterest: { sigla: 'PI', nome: 'Pinterest', cor: 'var(--rede-pinterest)' },
};

/** Rede que ainda não tem cor no padrão fica neutra — nunca pega emprestada a cor de outra. */
export const corDaRede = (rede: string): string => REDES[rede]?.cor ?? 'var(--rede-outra)';

export const siglaDaRede = (rede: string): string =>
  REDES[rede]?.sigla ?? rede.slice(0, 2).toUpperCase();

export const nomeDaRede = (rede: string): string => REDES[rede]?.nome ?? rede;

/** O dia em que os selos passaram a usar a cor dos gráficos, para a tela poder dizer o que mudou a
 *  quem já tinha decorado o vermelho do YouTube. Sai daqui quando deixar de ser novidade. */
export const CORES_TROCADAS_EM = '02/12';
