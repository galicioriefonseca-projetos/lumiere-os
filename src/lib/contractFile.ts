/** PDF do contrato assinado: envio (agência) e abertura (agência ou cliente). */

export const CONTRACT_PDF_MAX_BYTES = 3 * 1024 * 1024;

function readAsBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || '').split(',')[1] || '');
    reader.onerror = () => reject(new Error('Não foi possível ler o arquivo.'));
    reader.readAsDataURL(file);
  });
}

export function validateContractPdf(file: File): string | null {
  const isPdf = file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf');
  if (!isPdf) return 'Escolha um arquivo PDF.';
  if (file.size > CONTRACT_PDF_MAX_BYTES) return 'O PDF passa de 3 MB. Comprima o arquivo e tente de novo.';
  return null;
}

export async function uploadContractPdf(contractId: string, file: File, idToken: string) {
  const problem = validateContractPdf(file);
  if (problem) throw new Error(problem);
  const dataBase64 = await readAsBase64(file);
  const res = await fetch(`/api/client-portal/contracts/${encodeURIComponent(contractId)}/file`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${idToken}` },
    body: JSON.stringify({ fileName: file.name, dataBase64 }),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error || 'Erro ao enviar o PDF.');
  return body.signedFile as { name: string; size: number; sha256: string; uploadedAt: number };
}

export async function removeContractPdf(contractId: string, idToken: string) {
  const res = await fetch(`/api/client-portal/contracts/${encodeURIComponent(contractId)}/file`, {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${idToken}` },
  });
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new Error(body.error || 'Erro ao remover o PDF.');
  }
}

/**
 * Abre o PDF numa nova aba. A aba é aberta antes do download (no clique),
 * senão o bloqueador de pop-up do navegador impede.
 */
export async function openContractPdf(contractId: string, idToken: string | Promise<string>, fileName = 'contrato.pdf') {
  const win = window.open('', '_blank');
  try {
    const res = await fetch(`/api/client-portal/contracts/${encodeURIComponent(contractId)}/file`, {
      headers: { Authorization: `Bearer ${await idToken}` },
    });
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      throw new Error(body.error || 'Não foi possível abrir o PDF.');
    }
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    if (win) {
      win.location.href = url;
    } else {
      const a = document.createElement('a');
      a.href = url;
      a.download = fileName;
      document.body.appendChild(a);
      a.click();
      a.remove();
    }
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  } catch (err) {
    win?.close();
    throw err;
  }
}

export function formatFileSize(bytes: number) {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1).replace('.', ',')} MB`;
}
