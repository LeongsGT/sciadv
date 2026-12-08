import { baixarArquivoAssinatura } from '@/lib/api';

/** Entrega o PDF da página aberta de assinatura sem exigir login (vale o token do link). */
export async function GET(_: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const r = await baixarArquivoAssinatura(token);
  if (!r.ok) return new Response(await r.text(), { status: r.status });
  return new Response(r.body, {
    status: r.status,
    headers: {
      'content-type': r.headers.get('content-type') ?? 'application/pdf',
      'content-disposition': r.headers.get('content-disposition') ?? 'inline',
      'cache-control': 'private, no-store',
      'x-content-type-options': 'nosniff',
    },
  });
}
