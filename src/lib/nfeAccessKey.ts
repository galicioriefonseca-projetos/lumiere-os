/**
 * Chave de acesso da NF-e (44 dígitos), que é o código de barras impresso no DANFE.
 * Ela não traz os itens da nota: só identifica a nota (UF, data, CNPJ do emitente, modelo, série e número).
 * Os itens continuam vindo do XML.
 */
export interface NfeAccessKeyInfo {
  key: string;
  ufCode: string;
  uf: string;
  yearMonth: string; // MM/AAAA
  cnpj: string; // formatado
  cnpjDigits: string;
  model: string; // 55 = NF-e, 65 = NFC-e
  series: string;
  number: string;
  valid: boolean; // dígito verificador confere
}

const UF_BY_CODE: Record<string, string> = {
  "11": "RO", "12": "AC", "13": "AM", "14": "RR", "15": "PA", "16": "AP", "17": "TO",
  "21": "MA", "22": "PI", "23": "CE", "24": "RN", "25": "PB", "26": "PE", "27": "AL", "28": "SE", "29": "BA",
  "31": "MG", "32": "ES", "33": "RJ", "35": "SP", "41": "PR", "42": "SC", "43": "RS",
  "50": "MS", "51": "MT", "52": "GO", "53": "DF",
};

export function nfeKeyCheckDigit(first43: string): number {
  let weight = 2;
  let sum = 0;
  for (let i = first43.length - 1; i >= 0; i--) {
    sum += Number(first43[i]) * weight;
    weight = weight === 9 ? 2 : weight + 1;
  }
  const rest = sum % 11;
  return rest < 2 ? 0 : 11 - rest;
}

/** Aceita a chave com espaços ou pontuação (como vem do leitor ou do DANFE). Retorna null se não tiver 44 dígitos. */
export function parseNfeAccessKey(raw: string): NfeAccessKeyInfo | null {
  const key = String(raw || "").replace(/\D/g, "");
  if (key.length !== 44) return null;
  const cnpjDigits = key.slice(6, 20);
  const valid = nfeKeyCheckDigit(key.slice(0, 43)) === Number(key[43]);
  return {
    key,
    ufCode: key.slice(0, 2),
    uf: UF_BY_CODE[key.slice(0, 2)] || "?",
    yearMonth: `${key.slice(4, 6)}/20${key.slice(2, 4)}`,
    cnpj: cnpjDigits.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, "$1.$2.$3/$4-$5"),
    cnpjDigits,
    model: key.slice(20, 22),
    series: String(Number(key.slice(22, 25))),
    number: String(Number(key.slice(25, 34))),
    valid,
  };
}

/** Agrupa de 4 em 4, como no DANFE. */
export function formatNfeAccessKey(key: string): string {
  return key.replace(/\D/g, "").replace(/(\d{4})(?=\d)/g, "$1 ");
}
