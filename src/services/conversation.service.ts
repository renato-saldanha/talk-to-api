import { Injectable } from "@nestjs/common";
import { PrismaService } from "../core/prisma/prisma.service";
import { Status, FunnelStep } from "@prisma/client";
import { SessionService } from "./session.service";

@Injectable()
export class ConversationService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly sessionService: SessionService,
  ) {}

  async findOrCreateConversation(phoneNumber: string) {
    let conversation = await this.prisma.conversation.findUnique({
      where: { phoneNumber },
    });

    if (!conversation) {
      conversation = await this.prisma.conversation.create({
        data: {
          phoneNumber,
          status: Status.active,
          funnelStep: FunnelStep.collect_name,
          lastActivity: new Date(),
        },
      });
    } else {
      const isExpired = this.sessionService.isExpired(
        conversation.lastActivity,
      );
      if (isExpired && conversation.status === Status.active) {
        conversation = await this.prisma.conversation.update({
          where: { id: conversation.id },
          data: { status: Status.expired },
        });
      }
    }

    return conversation;
  }

  async updateConversation(
    phoneNumber: string,
    data: {
      status?: Status;
      funnelStep?: FunnelStep;
      name?: string;
      age?: number;
      purchaseReason?: string;
      qualified?: boolean;
      // Número grava o valor; `{ increment }` vira `SET badStreak = badStreak + n`
      // no banco, atômico entre turnos simultâneos (Regra 3).
      badStreak?: number | { increment: number };
      // Mesma forma da sequência: zera com avanço, soma 1 sem avanço (Regra 3).
      noProgressTurns?: number | { increment: number };
    },
  ) {
    return this.prisma.conversation.update({
      where: { phoneNumber },
      data: {
        ...data,
        lastActivity: new Date(),
      },
    });
  }

  /**
   * Encerra a conversa por abuso numa transação (Regra 3, dados.md): status,
   * sequência final, `finishedAt`/`lastActivity` com o mesmo instante e a
   * despedida no histórico. A condição `status = active` evita duas despedidas
   * quando duas mensagens simultâneas completam a sequência; nesse caso devolve
   * `false` sem gravar nada. A despedida chega por parâmetro porque `services`
   * não depende de `conversations` (arquitetura.md). `noProgressTurns` só é
   * gravado quando informado: o encerramento decidido pelo código (F02) não o
   * passa e o contador não muda; o `no_progress` (F07) grava o limite.
   */
  async closeForAbuse(
    conversationId: string,
    streak: number,
    finishedAt: Date,
    farewell: string,
    noProgressTurns?: number,
  ): Promise<boolean> {
    return this.prisma.$transaction(async (tx) => {
      const { count } = await tx.conversation.updateMany({
        where: { id: conversationId, status: Status.active },
        data: {
          status: Status.abuse,
          badStreak: streak,
          ...(noProgressTurns === undefined ? {} : { noProgressTurns }),
          finishedAt,
          lastActivity: finishedAt,
        },
      });
      if (count === 0) {
        return false;
      }
      await tx.message.create({
        data: {
          conversationId,
          role: "assistant",
          content: farewell,
        },
      });
      return true;
    });
  }

  async getConversationStatus(phoneNumber: string) {
    const conversation = await this.prisma.conversation.findUnique({
      where: { phoneNumber },
    });

    if (!conversation) {
      return null;
    }

    const isExpired = this.sessionService.isExpired(conversation.lastActivity);
    if (isExpired && conversation.status === Status.active) {
      await this.prisma.conversation.update({
        where: { id: conversation.id },
        data: { status: Status.expired },
      });
      conversation.status = Status.expired;
    }

    return {
      phoneNumber: conversation.phoneNumber,
      status: conversation.status,
      funnelStep: conversation.funnelStep,
      variables: {
        name: conversation.name || undefined,
        age: conversation.age ?? undefined,
        purchaseReason: conversation.purchaseReason || undefined,
      },
    };
  }

  async createMessage(conversationId: string, role: string, content: string) {
    return this.prisma.message.create({
      data: {
        conversationId,
        role,
        content,
      },
    });
  }

  async getMessages(conversationId: string) {
    return this.prisma.message.findMany({
      where: { conversationId },
      orderBy: { timestamp: "asc" },
    });
  }
}
