import {
  CanActivate,
  ExecutionContext,
  HttpException,
  HttpStatus,
  Injectable,
} from "@nestjs/common";
import { createHash } from "crypto";
import { UsageLimitService } from "../services/usage-limit.service";
import {
  MSG_LLM_KEY_MISSING,
  MSG_PINECONE_KEY_MISSING,
} from "../core/provider-errors";
import { getLlmApiKey } from "../core/llm-config";
import { buildBlockMessage } from "../services/abuse-block";

function intFromEnv(name: string, fallback: number): number {
  const value = parseInt(process.env[name] || "", 10);
  return value > 0 ? value : fallback;
}

export function getClientIp(req: any): string {
  const forwarded = req.headers?.["x-forwarded-for"];
  const first = Array.isArray(forwarded) ? forwarded[0] : forwarded;
  return (
    req.headers?.["x-real-ip"] ||
    (first ? String(first).split(",")[0].trim() : "") ||
    req.ip ||
    "unknown"
  );
}

/**
 * Hash SHA-256 de 16 caracteres do IP do cliente: a unica forma como o IP e
 * gravado ou logado (Regra 10). Guard e ouvinte do strike usam esta funcao, para
 * que o hash do strike seja o mesmo do bloqueio.
 */
export function getClientIpHash(req: {
  headers?: Record<string, unknown>;
  ip?: string;
}): string {
  return createHash("sha256")
    .update(getClientIp(req))
    .digest("hex")
    .slice(0, 16);
}

/**
 * Protege a rota publica de mensagens: exige as chaves dos provedores e, em
 * modo demonstracao (DEMO_MODE=1), recusa IP bloqueado e aplica limite por IP e
 * limite diario global. Ordem (Regra 11): chaves, DEMO_MODE, bloqueio do IP,
 * limite por minuto, por dia e global.
 */
@Injectable()
export class MessageProtectionGuard implements CanActivate {
  constructor(private readonly usageLimit: UsageLimitService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    if (!getLlmApiKey()) {
      throw new HttpException(
        MSG_LLM_KEY_MISSING,
        HttpStatus.SERVICE_UNAVAILABLE,
      );
    }
    if (!process.env.PINECONE_API_KEY) {
      throw new HttpException(
        MSG_PINECONE_KEY_MISSING,
        HttpStatus.SERVICE_UNAVAILABLE,
      );
    }

    if (process.env.DEMO_MODE !== "1") {
      return true;
    }

    const req = context.switchToHttp().getRequest();
    const ip = getClientIpHash(req);
    const now = new Date();

    // Antes de qualquer contador: IP bloqueado nao consome a cota por IP nem a
    // global e nao chega ao servico (Regra 11). Falha na leitura propaga como as
    // dos contadores: 500, sem LLM.
    const block = await this.usageLimit.getBlockStatus(ip, now);
    if (block.blocked) {
      throw new HttpException(buildBlockMessage(), HttpStatus.FORBIDDEN);
    }

    const day = now.toISOString().slice(0, 10);
    const minute = now.toISOString().slice(0, 16);

    const perMinute = intFromEnv("RATE_LIMIT_IP_PER_MINUTE", 6);
    const perDay = intFromEnv("RATE_LIMIT_IP_PER_DAY", 60);
    const globalPerDay = intFromEnv("RATE_LIMIT_DAILY_TOTAL", 300);

    // Primeiro os limites por IP, para que requisicoes bloqueadas nao consumam a cota global
    if ((await this.usageLimit.hit(`ip-min:${ip}:${minute}`)) > perMinute) {
      throw new HttpException(
        "Muitas mensagens em pouco tempo. Aguarde um minuto e tente novamente.",
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
    if ((await this.usageLimit.hit(`ip-day:${ip}:${day}`)) > perDay) {
      throw new HttpException(
        "Você atingiu o limite diário de mensagens da demonstração. Volte amanhã.",
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    const total = await this.usageLimit.hit(`global:${day}`);
    if (total === 1) {
      await this.usageLimit.purgeOlderThanDays(2);
    }
    if (total > globalPerDay) {
      throw new HttpException(
        "O limite diário de mensagens da demonstração gratuita foi atingido. Volte amanhã.",
        HttpStatus.SERVICE_UNAVAILABLE,
      );
    }

    return true;
  }
}
