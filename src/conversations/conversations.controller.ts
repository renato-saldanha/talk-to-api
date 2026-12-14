import {
  Controller,
  Post,
  Get,
  Param,
  Body,
  Req,
  HttpCode,
  HttpException,
  HttpStatus,
  UseGuards,
} from "@nestjs/common";
import { ConversationsService } from "./conversations.service";
import { CreateMessageDto } from "./dto/create-message.dto";
import { MessageProtectionGuard } from "./message-protection.guard";
import { AbuseStrikeService } from "./abuse-strike.service";
import { buildBlockMessage } from "../services/abuse-block";
import {
  logFailure,
  mapProviderError,
  MSG_TURN_FAILED,
} from "../core/provider-errors";

@Controller("conversations")
export class ConversationsController {
  constructor(
    private readonly conversationsService: ConversationsService,
    private readonly abuseStrikes: AbuseStrikeService,
  ) {}

  @Post(":phoneNumber/messages")
  // 200 em todo turno processado, inclusive no encerramento por abuso (PRD §6 F02).
  @HttpCode(HttpStatus.OK)
  @UseGuards(MessageProtectionGuard)
  async createMessage(
    @Param("phoneNumber") phoneNumber: string,
    @Body() createMessageDto: CreateMessageDto,
    @Req() req: { headers?: Record<string, unknown>; ip?: string },
  ) {
    // Ouvinte do encerramento por abuso: registra o strike do IP (F04).
    const strikes = this.abuseStrikes.forRequest(req);
    try {
      const response = await this.conversationsService.processMessage(
        phoneNumber,
        createMessageDto.content,
        strikes.options,
      );
      // O encerramento que completou o limite de strikes bloqueou o IP: a
      // resposta leva o sinal e a mesma mensagem do 403 (Regra 7).
      if (strikes.blocked()) {
        return {
          ...response,
          ipBlocked: true,
          blockMessage: buildBlockMessage(),
        };
      }
      return response;
    } catch (error) {
      // A mensagem de um erro não traduzido pode trazer o corpo da resposta do provedor: não vai ao cliente.
      const response =
        mapProviderError(error) ??
        new HttpException(MSG_TURN_FAILED, HttpStatus.INTERNAL_SERVER_ERROR);
      // 409 e 410 são o estado da conversa, não falha: só o resto vai para o log.
      if (!(error instanceof HttpException)) {
        logFailure(
          "Falha ao processar a mensagem",
          error,
          response.getStatus(),
        );
      }
      throw response;
    }
  }

  @Get(":phoneNumber/status")
  async getStatus(@Param("phoneNumber") phoneNumber: string) {
    try {
      const status = await this.conversationsService.getStatus(phoneNumber);
      if (!status) {
        throw new HttpException("Conversation not found", HttpStatus.NOT_FOUND);
      }
      return status;
    } catch (error) {
      if (error instanceof HttpException) {
        throw error;
      }
      throw new HttpException(
        error.message || "Internal server error",
        HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }
  }
}
