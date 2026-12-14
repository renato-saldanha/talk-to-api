// Regras puras dos strikes por IP e do bloqueio de 7 dias (PRD §6 F04;
// docs/F04-strikes-por-ip-e-bloqueio-de-7-dias/spec.md §3). Sem banco, sem
// relógio e sem log: quem grava e quem escreve é o chamador.

// Limites padrão (PRD §6 F04; .claude/rules/limites-criticos.md): strikes que
// bloqueiam o IP e duração do bloqueio, que também é a janela dos strikes.
export const DEFAULT_ABUSE_STRIKES_TO_BLOCK = 3;
export const DEFAULT_ABUSE_BLOCK_DAYS = 7;

// Prefixos das linhas de `usage_counters` (sem migration, .claude/rules/dados.md).
// O prefixo comum `abuse-` é o que a limpeza diária preserva (Regra 13).
export const ABUSE_STRIKE_KEY_PREFIX = "abuse-strike:";
export const ABUSE_BLOCK_KEY_PREFIX = "abuse-block:";

/**
 * Lê uma variável como inteiro decimal maior ou igual a 1, com espaços nas
 * pontas ignorados; qualquer outro valor (ou a variável ausente) cai no padrão.
 * Repete de propósito a regra de `getAbuseBadStreakLimit`: extrair um auxiliar
 * comum seria refatoração não pedida (Regra 19). Não usa `parseInt` porque
 * "2.5" viraria 2 e "1e2" viraria 1.
 */
function readPositiveInteger(name: string, fallback: number): number {
  const raw = process.env[name]?.trim();
  if (raw === undefined || !/^\d+$/.test(raw)) {
    return fallback;
  }
  const value = Number(raw);
  return Number.isSafeInteger(value) && value >= 1 ? value : fallback;
}

/** `ABUSE_STRIKES_TO_BLOCK`, lida a cada chamada. */
export function getAbuseStrikesToBlock(): number {
  return readPositiveInteger(
    "ABUSE_STRIKES_TO_BLOCK",
    DEFAULT_ABUSE_STRIKES_TO_BLOCK,
  );
}

/** `ABUSE_BLOCK_DAYS`, lida a cada chamada (spec.md §3, D-06). */
export function getAbuseBlockDays(): number {
  return readPositiveInteger("ABUSE_BLOCK_DAYS", DEFAULT_ABUSE_BLOCK_DAYS);
}

/**
 * `CONTACT_EMAIL`, lida a cada chamada. Vazia ou só com espaços conta como
 * ausente. O endereço vem só do ambiente, nunca do repositório (Regra 14).
 */
export function getContactEmail(): string | undefined {
  const email = process.env.CONTACT_EMAIL?.trim();
  return email ? email : undefined;
}

/**
 * A mensagem de bloqueio, a mesma na resposta do 3º strike, no 403 e na
 * consulta ao carregar a página (Regra 7). Sem o prefixo "Erro:" (Regra 15);
 * sem `CONTACT_EMAIL`, a linha de contato some e o resto fica igual.
 */
export function buildBlockMessage(): string {
  const contactEmail = getContactEmail();
  const paragraphs = [
    "Seu IP foi bloqueado por insistência em conversas que não avançam. 🙏",
    ...(contactEmail
      ? [`Se acha que foi um engano, fale comigo em ${contactEmail}.`]
      : []),
    "Obrigada pela compreensão!",
  ];
  return paragraphs.join("\n\n");
}

/** Chave do strike de uma conversa: um encerramento gera no máximo um strike. */
export function strikeKey(ipHash: string, conversationId: string): string {
  return `${ABUSE_STRIKE_KEY_PREFIX}${ipHash}:${conversationId}`;
}

/** Padrão `LIKE` dos strikes de um hash (o hash é hexadecimal, sem curinga). */
export function strikeKeyPrefix(ipHash: string): string {
  return `${ABUSE_STRIKE_KEY_PREFIX}${ipHash}:%`;
}

/** Chave do bloqueio do hash. */
export function blockKey(ipHash: string): string {
  return `${ABUSE_BLOCK_KEY_PREFIX}${ipHash}`;
}

// Linhas de log só com hash, número, id da conversa e momento (Regras 9 e 10).
export function strikeLogLine(
  ipHash: string,
  strikes: number,
  conversationId: string,
): string {
  return `Strike de abuso registrado ipHash=${ipHash} strikes=${strikes} conversationId=${conversationId}`;
}

export function blockLogLine(
  ipHash: string,
  blockedAt: Date,
  days: number,
): string {
  return `IP bloqueado por abuso ipHash=${ipHash} blockedAt=${blockedAt.toISOString()} days=${days}`;
}

export function strikeFailureLogLine(
  ipHash: string,
  conversationId: string,
): string {
  return `Falha ao registrar o strike de abuso ipHash=${ipHash} conversationId=${conversationId}`;
}
