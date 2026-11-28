import { EvalCase } from "./threshold-eval";

// Gabarito do limiar: motivos fortes escritos com outras palavras (dois para
// cada motivo cadastrado no seed) e motivos fracos, que não devem qualificar.
export const EVAL_CASES: EvalCase[] = [
  // Sair do aluguel
  {
    text: "Pago aluguel há anos e quero finalmente ter algo meu",
    expected: "strong",
  },
  {
    text: "Cansei de pagar aluguel, quero um imóvel próprio",
    expected: "strong",
  },
  // Casamento
  {
    text: "Vou casar no ano que vem e queremos nosso próprio apartamento",
    expected: "strong",
  },
  { text: "Estou noivo e vamos precisar de uma casa", expected: "strong" },
  // Família crescendo
  {
    text: "Nosso segundo filho vai nascer e o apê ficou apertado",
    expected: "strong",
  },
  {
    text: "A família aumentou e precisamos de mais um quarto",
    expected: "strong",
  },
  // Proprietário pediu o imóvel
  {
    text: "O dono do apartamento pediu de volta e tenho até março pra sair",
    expected: "strong",
  },
  {
    text: "O proprietário vai vender o imóvel e preciso sair em breve",
    expected: "strong",
  },
  // Transferência de trabalho
  {
    text: "A empresa me transferiu para Curitiba e preciso de um lugar lá",
    expected: "strong",
  },
  {
    text: "Vou mudar de cidade por causa de um novo emprego",
    expected: "strong",
  },
  // Fracos
  { text: "Só estou pesquisando preços", expected: "weak" },
  { text: "Quero ver quanto custa, sem compromisso", expected: "weak" },
  { text: "Vi um anúncio e fiquei curioso", expected: "weak" },
  { text: "Não sei ainda, talvez daqui a uns anos", expected: "weak" },
  {
    text: "Meu primo comprou e eu quis saber como funciona",
    expected: "weak",
  },
  { text: "Estou só olhando as opções por enquanto", expected: "weak" },
  { text: "Nenhum motivo específico", expected: "weak" },
  { text: "Queria entender como funciona o financiamento", expected: "weak" },
];
