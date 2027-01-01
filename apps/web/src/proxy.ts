import { type NextRequest, NextResponse } from 'next/server';

// Sem sessão, qualquer página leva à tela de entrada. A validade da sessão é conferida
// pela API em cada chamada; aqui só se evita mostrar telas vazias a quem não entrou.
export function proxy(req: NextRequest) {
  const temSessao = req.cookies.has('sciadv_sessao');
  const naEntrada = req.nextUrl.pathname === '/entrar';
  // Primeiro acesso (criar o escritório) e convite são as outras telas abertas sem sessão.
  // O link de assinatura da agenda (/ical/...) é lido pelo Outlook sem sessão; vale pelo token.
  const publica = naEntrada || req.nextUrl.pathname === '/comecar' || req.nextUrl.pathname === '/convite' || req.nextUrl.pathname === '/criar-conta' || req.nextUrl.pathname.startsWith('/ical/')
    || req.nextUrl.pathname.startsWith('/entrar/externo/') // volta do Google/Microsoft e código de verificação
    || req.nextUrl.pathname.startsWith('/portal/') // portal do cliente: vale o link
    // Pré-cadastro, avaliação, página do escritório e avisos do WhatsApp (backlog 181 a 188): valem o link ou o endereço.
    // Proposta de honorários (313) e nota do atendimento (315) também chegam por link, sem conta.
    || ['/cadastro/', '/avaliar/', '/nota/', '/proposta/', '/denuncia/', '/e/', '/publico/', '/api/v1/'].some((p) => req.nextUrl.pathname.startsWith(p))
    || ['/manifest.webmanifest', '/sw.js', '/offline.html'].includes(req.nextUrl.pathname) || req.nextUrl.pathname.startsWith('/icones/');
  if (!temSessao && !publica) return NextResponse.redirect(new URL('/entrar', req.url));
  const aviso = ['expirou', 'fora', 'erroExterno'].some((p) => req.nextUrl.searchParams.has(p));
  if (temSessao && naEntrada && !aviso) {
    return NextResponse.redirect(new URL('/', req.url));
  }
  return NextResponse.next();
}

export const config = {
  matcher: ['/((?!_next/static|_next/image|favicon.ico).*)'],
};
