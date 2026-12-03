import { clsx, type ClassValue } from "clsx"
import { twMerge } from "tailwind-merge"

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs))
}

export function formatBRL(value: number) {
  return new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(value);
}

export function formatDocument(value: string) {
  const digits = value.replace(/\D/g, '');
  if (digits.length <= 11) {
    return digits
      .replace(/(\d{3})(\d)/, '$1.$2')
      .replace(/(\d{3})(\d)/, '$1.$2')
      .replace(/(\d{3})(\d{1,2})$/, '$1-$2');
  }
  return digits
    .replace(/^(\d{2})(\d)/, '$1.$2')
    .replace(/^(\d{2})\.(\d{3})(\d)/, '$1.$2.$3')
    .replace(/\.(\d{3})(\d)/, '.$1/$2')
    .replace(/(\d{4})(\d)/, '$1-$2')
    .slice(0, 18);
}

export function formatPhone(value: string) {
  const digits = value.replace(/\D/g, '');
  if (digits.length <= 10) {
    return digits
      .replace(/(\d{2})(\d)/, '($1) $2')
      .replace(/(\d{4})(\d)/, '$1-$2');
  }
  return digits
    .replace(/(\d{2})(\d)/, '($1) $2')
    .replace(/(\d{5})(\d)/, '$1-$2')
    .slice(0, 15);
}

/**
 * Retorna a data no formato YYYY-MM-DD considerando o fuso horário local do usuário,
 * evitando que UTC avance de dia prematuramente após as 18h/21h.
 */
export function getLocalDateString(d: Date = new Date()): string {
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

/**
 * Retorna a data de ontem no formato YYYY-MM-DD considerando o fuso horário local.
 */
export function getYesterdayDateString(): string {
  const d = new Date();
  d.setDate(d.getDate() - 1);
  return getLocalDateString(d);
}

/**
 * Formata datas com precisão brasileira (ex: 02/10/2026),
 * sem risco de regressão de 1 dia decorrente de interpretações UTC em strings 'YYYY-MM-DD'.
 */
export function formatDateBR(dateInput?: string | number | Date | null): string {
  if (!dateInput) return 'Não informado';

  if (typeof dateInput === 'string') {
    const trimmed = dateInput.trim();
    // Caso padrão 'YYYY-MM-DD' ou 'YYYY-MM-DDTHH:mm:ss...'
    const match = trimmed.match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (match) {
      const [, year, month, day] = match;
      return `${day}/${month}/${year}`;
    }
  }

  const d = new Date(dateInput);
  if (Number.isNaN(d.getTime())) return 'Não informado';

  // Se for Timestamp ou Date com horário
  return d.toLocaleDateString('pt-BR');
}

/**
 * Converte strings 'YYYY-MM-DD' ou 'YYYY-MM' em Date local (12:00:00)
 * para evitar deslocamento de dia/mês por UTC-3 no Safari e Chrome.
 */
export function parseLocalDate(dateInput?: string | number | Date | null): Date | null {
  if (dateInput === null || dateInput === undefined || dateInput === '') return null;
  if (dateInput instanceof Date) {
    return Number.isNaN(dateInput.getTime()) ? null : dateInput;
  }
  if (typeof dateInput === 'number') {
    const d = new Date(dateInput);
    return Number.isNaN(d.getTime()) ? null : d;
  }

  const trimmed = String(dateInput).trim();
  if (!trimmed) return null;

  const ymOnly = trimmed.match(/^(\d{4})-(\d{2})$/);
  if (ymOnly) {
    const year = Number(ymOnly[1]);
    const month = Number(ymOnly[2]) - 1;
    const d = new Date(year, month, 1, 12, 0, 0, 0);
    return Number.isNaN(d.getTime()) ? null : d;
  }

  const ymdOnly = trimmed.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (ymdOnly) {
    const year = Number(ymdOnly[1]);
    const month = Number(ymdOnly[2]) - 1;
    const day = Number(ymdOnly[3]);
    const d = new Date(year, month, day, 12, 0, 0, 0);
    return Number.isNaN(d.getTime()) ? null : d;
  }

  const parsed = new Date(trimmed);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

/**
 * Converte data ('YYYY-MM-DD') + horário opcional ('H:mm' ou 'HH:mm') para epoch ms
 * de forma segura no Safari/WebKit (macOS e iOS), que retorna NaN para horários sem zero à esquerda.
 */
export function parseLocalDateTimeMs(dateStr?: string | null, timeStr?: string | null): number {
  if (!dateStr) return 0;
  const cleanDate = String(dateStr).trim();
  const ymdMatch = cleanDate.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (!ymdMatch) {
    const fallback = new Date(cleanDate).getTime();
    return Number.isNaN(fallback) ? 0 : fallback;
  }

  const year = Number(ymdMatch[1]);
  const month = Number(ymdMatch[2]) - 1;
  const day = Number(ymdMatch[3]);

  let hour = 0;
  let minute = 0;
  let second = 0;

  if (timeStr && typeof timeStr === 'string') {
    const timeMatch = timeStr.trim().match(/^(\d{1,2}):(\d{1,2})(?::(\d{1,2}))?/);
    if (timeMatch) {
      hour = Math.min(23, Math.max(0, Number(timeMatch[1]) || 0));
      minute = Math.min(59, Math.max(0, Number(timeMatch[2]) || 0));
      second = Math.min(59, Math.max(0, Number(timeMatch[3]) || 0));
    }
  }

  const ms = new Date(year, month, day, hour, minute, second, 0).getTime();
  return Number.isNaN(ms) ? 0 : ms;
}

/**
 * Copia texto para a área de transferência com fallback para Safari/iOS e contextos restritos.
 */
export async function copyTextToClipboard(text: string): Promise<boolean> {
  if (!text) return false;

  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fallback via textarea abaixo para iOS Safari / chamadas após await / iframe
    }
  }

  if (typeof document === 'undefined') return false;

  try {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', '');
    textarea.style.position = 'fixed';
    textarea.style.top = '-9999px';
    textarea.style.left = '-9999px';
    textarea.style.opacity = '0';
    document.body.appendChild(textarea);

    const selection = document.getSelection();
    const previousRange = selection && selection.rangeCount > 0 ? selection.getRangeAt(0) : null;

    textarea.focus({ preventScroll: true });
    textarea.select();
    textarea.setSelectionRange(0, text.length);

    const copied = document.execCommand('copy');
    document.body.removeChild(textarea);

    if (previousRange && selection) {
      selection.removeAllRanges();
      selection.addRange(previousRange);
    }

    return copied;
  } catch {
    return false;
  }
}

/**
 * Abre URL externa com segurança em Mac Safari, iOS Safari, Android e PWAs standalone,
 * usando navegação direta como fallback quando pop-ups são bloqueados.
 */
export function openExternalUrl(url: string, target: '_blank' | '_self' = '_blank'): boolean {
  if (!url || typeof window === 'undefined') return false;
  if (target === '_self') {
    window.location.assign(url);
    return true;
  }

  try {
    const opened = window.open(url, '_blank', 'noopener,noreferrer');
    if (opened) {
      opened.opener = null;
      return true;
    }
  } catch {
    // Fallback below
  }

  window.location.assign(url);
  return false;
}


