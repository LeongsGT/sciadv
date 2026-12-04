'use client';

import { useEffect } from 'react';
import { dispensarNovidades } from '@/app/acoes';

/** Marca as novidades desta versão como vistas quando a tela "O que mudou" abre. */
export function VistoNovidades({ versao }: { versao: string }) {
  useEffect(() => {
    const fd = new FormData();
    fd.set('versao', versao);
    void dispensarNovidades(null, fd);
  }, [versao]);
  return null;
}
