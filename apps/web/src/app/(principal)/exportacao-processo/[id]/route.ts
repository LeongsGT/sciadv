import { baixarExportacaoProcesso } from '@/lib/api';

/** Repassa o ZIP organizado de um processo (backlog 433). */
export async function GET(_: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const r = await baixarExportacaoProcesso(id);
  if (!r.ok) return new Response(await r.text(), { status: r.status });
  return new Response(r.body, {
    status: r.status,
    headers: {
      'content-type': r.headers.get('content-type') ?? 'application/zip',
      'content-disposition': r.headers.get('content-disposition') ?? `attachment; filename="processo-${id}.zip"`,
      'cache-control': 'private, no-store',
    },
  });
}
