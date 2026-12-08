import { abrirDocLink } from '@/lib/api';

/** Encaminha a abertura do link público de documento (com senha opcional e identificação) para a API. */
export async function POST(req: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const ct = req.headers.get('content-type') ?? '';
  let senha: string | undefined;
  let quem: string | undefined;
  if (ct.includes('application/json')) {
    const j = (await req.json().catch(() => ({}))) as { senha?: string; quem?: string };
    senha = j.senha;
    quem = j.quem;
  } else {
    const fd = await req.formData();
    senha = String(fd.get('senha') ?? '') || undefined;
    quem = String(fd.get('quem') ?? '') || undefined;
  }
  const r = await abrirDocLink(token, { senha, quem });
  if (!r.ok) {
    return new Response(await r.text(), {
      status: r.status,
      headers: { 'content-type': r.headers.get('content-type') ?? 'application/json; charset=utf-8' },
    });
  }
  return new Response(r.body, {
    status: r.status,
    headers: {
      'content-type': r.headers.get('content-type') ?? 'application/octet-stream',
      'content-disposition': r.headers.get('content-disposition') ?? 'attachment',
      'cache-control': 'private, no-store',
      'x-content-type-options': 'nosniff',
    },
  });
}
