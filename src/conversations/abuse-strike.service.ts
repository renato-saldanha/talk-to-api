import { Injectable } from "@nestjs/common";
import { UsageLimitService } from "../services/usage-limit.service";
import {
  blockLogLine,
  getAbuseBlockDays,
  strikeFailureLogLine,
  strikeLogLine,
} from "../services/abuse-block";
import { AbuseClosedEvent } from "./abuse-closure";
import { ProcessMessageOptions } from "./conversations.service";
import { getClientIp, getClientIpHash } from "./message-protection.guard";

export interface RequestStrikes {
  /** Opcoes de `processMessage`: com `onAbuseClosed` so quando o strike vale. */
  options: ProcessMessageOptions;
  /** Verdadeiro se o strike deste turno completou o limite e bloqueou o IP. */
  blocked: () => boolean;
}

/**
 * Escreve uma linha de log e engole a falha do destino: o strike ja foi
 * gravado (ou a falha ja foi tratada), e um log indisponivel nao pode mudar o
 * encerramento nem a resposta.
 */
function writeLog(write: () => void): void {
  try {
    write();
  } catch {
    // Sem onde registrar: o destino do log e o que falhou.
  }
}

/**
 * Ouvinte do encerramento por abuso, por requisicao (F04): cada encerramento
 * gera um strike para o hash do IP da requisicao. Nao cria ouvinte sem
 * `DEMO_MODE=1` nem com IP desconhecido (Regra 12).
 */
@Injectable()
export class AbuseStrikeService {
  constructor(private readonly usageLimit: UsageLimitService) {}

  forRequest(req: {
    headers?: Record<string, unknown>;
    ip?: string;
  }): RequestStrikes {
    let blocked = false;
    const result: RequestStrikes = { options: {}, blocked: () => blocked };

    if (process.env.DEMO_MODE !== "1" || getClientIp(req) === "unknown") {
      return result;
    }

    const ipHash = getClientIpHash(req);
    result.options = {
      onAbuseClosed: async (event: AbuseClosedEvent): Promise<void> => {
        let outcome: { strikes: number; blocked: boolean };
        try {
          outcome = await this.usageLimit.recordStrike(
            ipHash,
            event.conversationId,
            event.finishedAt,
          );
        } catch {
          // O encerramento da F02 segue; sem strike, a resposta sai sem
          // `ipBlocked`. O erro em si nao vai ao log: so hash e id (Regra 10).
          writeLog(() =>
            console.error(strikeFailureLogLine(ipHash, event.conversationId)),
          );
          return;
        }

        blocked = outcome.blocked;
        writeLog(() =>
          console.warn(
            strikeLogLine(ipHash, outcome.strikes, event.conversationId),
          ),
        );
        if (outcome.blocked) {
          writeLog(() =>
            console.warn(
              blockLogLine(ipHash, event.finishedAt, getAbuseBlockDays()),
            ),
          );
        }
      },
    };
    return result;
  }
}
