'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';

export function NavLink({ href, children }: { href: string; children: React.ReactNode }) {
  const caminho = usePathname();
  const ativo = href === '/' ? caminho === '/' : caminho.startsWith(href);
  return (
    <Link
      href={href}
      aria-current={ativo ? 'page' : undefined}
      className={`whitespace-nowrap rounded-md px-3 py-1.5 text-sm ${ativo ? 'bg-fundo font-medium' : 'hover:bg-fundo'}`}
    >
      {children}
    </Link>
  );
}
