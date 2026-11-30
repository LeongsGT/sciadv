'use client';

import { TelaErro } from '@/components/tela-erro';
import './globals.css';

// Erro fora das telas principais (inclusive no próprio layout): página mínima com o mesmo aviso.
export default function ErroGeral(props: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <html lang="pt-BR">
      <body className="bg-fundo text-texto">
        <TelaErro {...props} />
      </body>
    </html>
  );
}
