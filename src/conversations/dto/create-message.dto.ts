import { IsString, IsNotEmpty, MaxLength } from "class-validator";

export class CreateMessageDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(500, {
    message: "A mensagem deve ter no máximo 500 caracteres",
  })
  content: string;
}
