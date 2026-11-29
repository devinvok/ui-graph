export interface Invoice { id: string; client: string; amount: number; notes: string }

export async function loadInvoices(): Promise<Invoice[]> {
  const res = await fetch('/api/invoices');
  return res.json();
}

export async function saveInvoiceApi(inv: Invoice) {
  return fetch(`/api/invoices/${inv.id}`, { method: 'PUT', body: JSON.stringify(inv) });
}

export async function deleteInvoiceApi(id: string) {
  return fetch(`/api/invoices/${id}`, { method: 'DELETE' });
}

export async function sendInvoiceApi(id: string, to: string) {
  return fetch('/api/invoices/send', { method: 'POST', body: JSON.stringify({ id, to }) });
}
