// AS REDES, NUM LUGAR SÓ (02/12/2026).
//
// De onde vem: o padrão de painel aprovado pelo dono hoje (`Cockpit/design_system/padrao-painel.md`,
// regra 6) — "as redes têm cor fixa em toda a casa, e texto nunca usa a cor da série".
//
// O QUE ESTAVA ERRADO AQUI, medido no próprio código em 02/12: este app tinha **dois** mapas de cor
// e nenhum deles era o do padrão.
//   · `PLAT_COR` (MktCrescimento) usava os quatro tons do padrão **cada um na rede seguinte**:
//     facebook com o azul que é do Instagram, youtube com o laranja que é do Facebook, tiktok com o
//     verde que é do YouTube — e ainda um quinto tom para o Instagram, que não existe no padrão;
//   · `REDE_SELO` (MarketingEspelho) usava as cores de marca das redes (IG rosa, FB azul).
// O Limelight achou exatamente a mesma rotação no código dele. Ou seja: a mesma cor queria dizer
// rede diferente em cada tela da casa.
//
// POR QUE ISSO IMPORTA MAIS DO QUE PARECE: cor é rótulo. O dono leu "azul = Facebook" no Radar
// durante meses, e a troca inverte isso. Por isso a tela **diz uma vez, escrito, que as cores
// mudaram e em que dia** — rótulo trocado em silêncio é o defeito que custou o dia 02/12 de manhã.
//
// Os valores moram no CSS (`--rede-*` em index.css, claro e escuro), nunca em hex solto no
// componente: R-014. Aqui ficam só os nomes.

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
export const corDaRede = (rede: string): string => REDES[rede]?.cor ?? 'var(--color-muted)';

export const siglaDaRede = (rede: string): string =>
  REDES[rede]?.sigla ?? rede.slice(0, 2).toUpperCase();

export const nomeDaRede = (rede: string): string => REDES[rede]?.nome ?? rede;

/** O dia em que as cores viraram o padrão da casa, para a tela poder avisar quem já tinha decorado
 *  as antigas. Sai daqui quando deixar de ser novidade — o dono decide quando. */
export const CORES_TROCADAS_EM = '02/12';
